import { encryptNhprPkcs1, isValidHpid, normalizeHpid } from './nhprCrypto.js';

const SUPPORTED_HPR_CATEGORIES = new Set(['1', '2', '3', 'Doctor', 'Nurse', 'Pharmacist']);

export function createHprService({ config, abdmFoundation, registryRepository }) {
  function assertCredentials() {
    if (!config.abdm.credentialsConfigured) {
      const err = new Error('ABDM sandbox credentials (ABDM_CLIENT_ID / ABDM_CLIENT_SECRET) are not configured.');
      err.status = 400;
      err.code = 'ABDM_CREDENTIALS_MISSING';
      throw err;
    }
  }

  async function callNhpr({ path, method = 'POST', body, headers = {}, operationType }) {
    assertCredentials();
    return abdmFoundation.callWithGatewayAuth({
      baseUrl: config.abdm.nhprBaseUrl,
      path,
      method,
      headers,
      body,
      operationType,
      milestone: 'M4'
    });
  }

  async function getNhprPublicKey() {
    const res = await callNhpr({
      path: '/api/v1/auth/cert',
      method: 'GET',
      operationType: 'm4_hpr_public_cert'
    });
    return typeof res.data === 'string' ? res.data : res.data?.publicKey || res.data?.cert;
  }

  return {
    async generateAadhaarLink() {
      const res = await callNhpr({
        path: '/aadhaar/generateLink',
        method: 'POST',
        body: { scopes: ['nhpr-register'], source: 'NHPR' },
        operationType: 'm4_aadhaar_generate_link'
      });

      const txnId = res.data?.txnId;
      const redirectUrl = res.data?.redirectUrl || res.data?.url || res.data?.link;
      const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();

      const session = await registryRepository.createAuthSession({
        txnId,
        authMethod: 'aadhaar_link',
        redirectUrl,
        redirectExpiresAt: expiresAt,
        status: 'initiated'
      });

      return {
        authSessionId: session.id,
        txnId,
        redirectUrl,
        redirectExpiresAt: expiresAt,
        status: session.status
      };
    },

    async pollAadhaarAuth({ txnId }) {
      if (!txnId) {
        const err = new Error('txnId is required.');
        err.status = 400;
        throw err;
      }
      const existing = await registryRepository.getAuthSessionByTxnId(txnId);
      if (existing?.redirect_expires_at && new Date(existing.redirect_expires_at).getTime() <= Date.now()) {
        await registryRepository.updateAuthSession({ txnId, status: 'expired' });
        const err = new Error('Aadhaar authentication redirect URL has expired (5-minute window). Generate a new link.');
        err.status = 410;
        err.code = 'AADHAAR_LINK_EXPIRED';
        throw err;
      }

      const res = await callNhpr({
        path: '/aadhaar/isAuthenticated',
        method: 'POST',
        body: { txnId },
        operationType: 'm4_aadhaar_is_authenticated'
      });

      // Official M4 spec: /aadhaar/isAuthenticated returns bare boolean true or false
      const authenticated = res.data === true || res.data?.authenticated === true;
      if (authenticated) {
        await registryRepository.updateAuthSession({
          txnId,
          aadhaarAuthenticated: true,
          status: 'aadhaar_verified'
        });
      }
      return { txnId, authenticated };
    },

    async verifyAadhaarAndCheckAccount({ txnId }) {
      if (!txnId) {
        const err = new Error('txnId is required.');
        err.status = 400;
        throw err;
      }

      const verifyRes = await callNhpr({
        path: '/v2/registration/aadhaar/verifyOTP',
        method: 'POST',
        body: { txnId },
        operationType: 'm4_aadhaar_verify_otp'
      });

      const existRes = await callNhpr({
        path: '/v1/registration/aadhaar/checkHpIdAccountExist',
        method: 'POST',
        body: { txnId },
        operationType: 'm4_check_hpid_exists'
      });

      const hprIdNumber = existRes.data?.hprIdNumber || null;
      const hprToken = existRes.data?.token || null;

      await registryRepository.updateAuthSession({
        txnId,
        aadhaarAuthenticated: true,
        hprIdNumber,
        hprToken,
        status: hprToken ? 'authenticated' : 'aadhaar_verified'
      });

      return {
        txnId,
        accountExists: Boolean(hprIdNumber),
        hprIdNumber,
        hasHprToken: Boolean(hprToken),
        kycProfile: {
          name: verifyRes.data?.name || null,
          gender: verifyRes.data?.gender || null,
          birthdate: verifyRes.data?.birthdate || null,
          mobileNumber: verifyRes.data?.mobileNumber || null
        }
      };
    },

    async createHpid({
      txnId,
      mobileNumber,
      otp,
      firstName,
      middleName = '',
      lastName,
      email,
      password,
      hprId,
      hpCategoryCode = 1,
      hpSubCategoryCode = 1,
      stateCode,
      districtCode,
      role = 0,
      roleSelected = 'HPR'
    }) {
      if (!txnId || !firstName || !lastName || !email || !password || !hprId) {
        const err = new Error('txnId, firstName, lastName, email, password, and hprId are required.');
        err.status = 400;
        throw err;
      }

      if (mobileNumber) {
        const cert = await getNhprPublicKey();
        const encryptedMobile = encryptNhprPkcs1({ plaintext: mobileNumber, publicKeyOrCert: cert });
        const demoRes = await callNhpr({
          path: '/v2/registration/aadhaar/demographicAuthViaMobile',
          method: 'POST',
          body: { txnId, mobileNumber: encryptedMobile },
          operationType: 'm4_demographic_auth_mobile'
        });

        if (demoRes.data?.verified === false) {
          if (!otp) {
            await callNhpr({
              path: '/v1/registration/aadhaar/generateMobileOTP',
              method: 'POST',
              body: { txnId, mobile: encryptedMobile },
              operationType: 'm4_generate_mobile_otp'
            });
            return { status: 'mobile_otp_required', txnId };
          }
          await callNhpr({
            path: '/v1/registration/aadhaar/verifyMobileOTP',
            method: 'POST',
            body: { txnId, otp },
            operationType: 'm4_verify_mobile_otp'
          });
        }
      }

      const createRes = await callNhpr({
        path: '/v2/registration/aadhaar/createHprIdWithPreVerified',
        method: 'POST',
        body: {
          idType: 'hpr_id',
          domainName: '@hpr.abdm',
          email,
          firstName,
          middleName,
          lastName,
          password,
          txnId,
          hprId,
          hpCategoryCode: Number(hpCategoryCode),
          hpSubCategoryCode: Number(hpSubCategoryCode),
          clientId: 'V4',
          ...(stateCode ? { stateCode } : {}),
          ...(districtCode ? { districtCode } : {}),
          council: false,
          role: Number(role)
        },
        operationType: 'm4_create_hpid'
      });

      const hprIdNumber = createRes.data?.hprIdNumber || null;
      const hprToken = createRes.data?.token || createRes.data?.hprToken || null;

      await registryRepository.updateAuthSession({
        txnId,
        hprIdNumber,
        hprId: createRes.data?.hprId || hprId,
        hprToken,
        roleSelected,
        status: 'authenticated'
      });

      return {
        status: 'created',
        txnId,
        hprIdNumber,
        hprId: createRes.data?.hprId || hprId,
        hasHprToken: Boolean(hprToken),
        roleSelected
      };
    },

    async loginWithPassword({ hprId, password }) {
      if (!hprId || !password) {
        const err = new Error('hprId and password are required.');
        err.status = 400;
        throw err;
      }

      const res = await callNhpr({
        path: '/api/v1/auth/authPassword',
        method: 'POST',
        body: { idType: '', domainName: '', hprId, password },
        operationType: 'm4_auth_password'
      });

      const txnId = res.data?.txnId || `pwd-${Date.now()}`;
      const hprToken = res.data?.token || res.data?.accessToken || null;
      const hprIdNumber = res.data?.hprIdNumber || (isValidHpid(hprId) ? normalizeHpid(hprId) : null);

      const session = await registryRepository.createAuthSession({
        txnId,
        authMethod: 'password',
        status: 'authenticated'
      });
      await registryRepository.updateAuthSession({
        txnId,
        hprIdNumber,
        hprId,
        hprToken,
        status: 'authenticated'
      });

      return {
        authSessionId: session.id,
        txnId,
        hprId,
        hprIdNumber,
        hasHprToken: Boolean(hprToken)
      };
    },

    async registerProfessional({ authSessionId, practitioner }) {
      if (!authSessionId || !practitioner) {
        const err = new Error('authSessionId and practitioner payload are required.');
        err.status = 400;
        throw err;
      }
      const category = String(practitioner.healthProfessionalType || practitioner.categoryCode || '');
      if (!SUPPORTED_HPR_CATEGORIES.has(category)) {
        const err = new Error(
          `Unsupported HPR professional category "${category}". Supported categories: Doctor (1), Nurse (2), Pharmacist (3).`
        );
        err.status = 400;
        err.code = 'UNSUPPORTED_HPR_CATEGORY';
        throw err;
      }

      const session = await registryRepository.getAuthSessionById(authSessionId);
      if (!session?.hpr_token) {
        const err = new Error('Valid HPR session with hprToken is required before professional registration.');
        err.status = 400;
        err.code = 'HPR_TOKEN_REQUIRED';
        throw err;
      }

      const res = await callNhpr({
        path: '/apis/v1/doctors/register-professional-new',
        method: 'POST',
        body: {
          hprToken: session.hpr_token,
          practitioner
        },
        operationType: 'm4_register_professional'
      });

      const hprIdNumber = res.data?.hprId || res.data?.hprIdNumber || session.hpr_id_number;
      const saved = await registryRepository.upsertProfessional({
        hprIdNumber,
        hprId: session.hpr_id,
        fullName: practitioner.personalInformation?.fullName || practitioner.fullName || 'HPR Professional',
        categoryCode: category,
        subCategoryCode: practitioner.subCategoryCode || null,
        systemOfMedicine: practitioner.registrationAcademic?.systemOfMedicine || null,
        councilCode: practitioner.registrationAcademic?.councilName || null,
        registrationNumber: practitioner.registrationAcademic?.registrationNumber || null,
        registrationStatus: res.data?.status || 'submitted',
        rawProfile: res.data || practitioner
      });

      return { professional: saved, registryResponse: res.data };
    },

    async lookupProfessional({ hprId, mobile }) {
      if (hprId) {
        const cleanHpid = normalizeHpid(hprId);
        if (!isValidHpid(cleanHpid)) {
          const err = new Error('Invalid HPID format. Expected 14 digits.');
          err.status = 400;
          err.code = 'INVALID_HPID_FORMAT';
          throw err;
        }
        const existsRes = await callNhpr({
          path: `/v1/search/existsByHprId/${encodeURIComponent(cleanHpid)}`,
          method: 'GET',
          operationType: 'm4_hpr_exists'
        });
        if (existsRes.data === false || existsRes.data?.exists === false) {
          return { found: false, hprIdNumber: cleanHpid, profile: null };
        }
        const profileRes = await callNhpr({
          path: `/v1/search/searchByHprId/${encodeURIComponent(cleanHpid)}`,
          method: 'GET',
          operationType: 'm4_hpr_search_by_id'
        });
        return { found: true, hprIdNumber: cleanHpid, profile: profileRes.data };
      }

      if (mobile) {
        const res = await callNhpr({
          path: `/v1/search/searchByMobile/${encodeURIComponent(String(mobile).trim())}`,
          method: 'GET',
          operationType: 'm4_hpr_search_by_mobile'
        });
        return { found: Boolean(res.data), profile: res.data };
      }

      const err = new Error('Either hprId or mobile query parameter is required.');
      err.status = 400;
      throw err;
    },

    async fetchMasterData(type) {
      const allowedPaths = {
        categories: '/hpid/get/categories',
        states: '/apis/v1/masters/states',
        medicalCouncils: '/apis/v1/masters/medical-councils',
        nurseCouncils: '/apis/v1/masters/nurse-councils',
        systemsOfMedicine: '/apis/v1/masters/system-of-medicines'
      };
      const path = allowedPaths[type];
      if (!path) {
        const err = new Error(`Unsupported master type "${type}".`);
        err.status = 400;
        throw err;
      }
      const res = await callNhpr({ path, method: 'GET', operationType: `m4_master_${type}` });
      return res.data;
    }
  };
}
