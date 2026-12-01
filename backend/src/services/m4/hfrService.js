import { isValidBridgeHipName, isValidFacilityId, isValidHpid, normalizeHpid } from './nhprCrypto.js';

export function createHfrService({ config, abdmFoundation, registryRepository }) {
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

  return {
    getReadiness() {
      const blockers = [];
      const warnings = [];
      if (!config.abdm.credentialsConfigured) {
        blockers.push('ABDM_CLIENT_ID / ABDM_CLIENT_SECRET are not configured.');
      }
      if (!config.abdm.bridgeConfigured) {
        warnings.push('ABDM_BRIDGE_ID is not configured; Bridge linkage will require an explicit bridgeId.');
      }
      return {
        nhprBaseUrl: config.abdm.nhprBaseUrl,
        bridgeId: config.abdm.bridgeId || null,
        bridgeConfigured: Boolean(config.abdm.bridgeConfigured),
        credentialsConfigured: Boolean(config.abdm.credentialsConfigured),
        blockers,
        warnings
      };
    },

    async getDashboardState() {
      const [authSessions, professionals, facilities, profFacilityLinks, bridgeLinks] = await Promise.all([
        registryRepository.listAuthSessions(),
        registryRepository.listProfessionals(),
        registryRepository.listFacilities(),
        registryRepository.listProfessionalFacilityLinks(),
        registryRepository.listFacilityBridgeLinks()
      ]);
      return {
        readiness: this.getReadiness(),
        authSessions,
        professionals,
        facilities,
        profFacilityLinks,
        bridgeLinks
      };
    },

    async searchFacilities({ facilityName, facilityId, ownershipCode = '', stateLGDCode = '', districtLGDCode = '', pincode = '', page = 1, resultsPerPage = 10 }) {
      if (facilityId && !isValidFacilityId(facilityId)) {
        const err = new Error('Invalid Facility ID format. Expected 12 characters starting with "IN".');
        err.status = 400;
        err.code = 'INVALID_FACILITY_ID_FORMAT';
        throw err;
      }

      const safePage = Math.max(1, Math.min(Number.isFinite(Number(page)) ? Number(page) : 1, 100));
      const safeResultsPerPage = Math.max(1, Math.min(Number.isFinite(Number(resultsPerPage)) ? Number(resultsPerPage) : 10, 50));

      const res = await callNhpr({
        path: '/FacilityManagement/v1.5/facility/search',
        method: 'POST',
        body: {
          ownershipCode,
          subDistrictLGDCode: '',
          pincode,
          facilityName: facilityName || '',
          facilityId: facilityId || '',
          page: safePage,
          resultsPerPage: safeResultsPerPage,
          stateLGDCode,
          districtLGDCode
        },
        operationType: 'm4_hfr_search'
      });

      const facilities = res.data?.facilities || res.data?.content || [];
      return { count: facilities.length, facilities, raw: res.data };
    },

    async deduplicateFacility({ name, address, district, subDistrict, village = '', geolocation = '', facilityId = '' }) {
      if (!name || typeof name !== 'string' || !name.trim() || (!district && !address)) {
        const err = new Error('Facility name and district or address are required for deduplication.');
        err.status = 400;
        throw err;
      }
      const res = await callNhpr({
        path: '/search/address/filter/deduplicate',
        method: 'POST',
        body: { name: name.trim(), address, district, subDistrict, village, geolocation, facilityId },
        operationType: 'm4_hfr_deduplicate'
      });
      return res.data;
    },

    async onboardFacilityBasic({ authSessionId, facilityInformation }) {
      if (!authSessionId || !facilityInformation?.facilityName) {
        const err = new Error('authSessionId and facilityInformation.facilityName are required.');
        err.status = 400;
        throw err;
      }
      const session = await registryRepository.getAuthSessionById(authSessionId);
      if (!session?.hpr_token) {
        const err = new Error('Valid HPR session with hprToken (x-hprid-auth) is required for HFR onboarding.');
        err.status = 400;
        err.code = 'HPR_TOKEN_REQUIRED';
        throw err;
      }

      const res = await callNhpr({
        path: '/v1.5/facility/basic-information',
        method: 'POST',
        headers: { 'x-hprid-auth': session.hpr_token },
        body: { trackingId: '', facilityInformation },
        operationType: 'm4_hfr_basic_info'
      });

      const trackingId = res.data?.trackingId || res.data?.id;
      const addr = facilityInformation.facilityAddressDetails || {};
      const saved = await registryRepository.upsertFacility({
        trackingId,
        facilityId: res.data?.facilityId || null,
        facilityName: facilityInformation.facilityName,
        ownershipCode: facilityInformation.ownershipCode || null,
        systemOfMedicine: facilityInformation.systemOfMedicineCode || null,
        facilityType: facilityInformation.facilityTypeCode || null,
        stateLgdCode: addr.stateLGDCode || null,
        districtLgdCode: addr.districtLGDCode || null,
        subDistrictLgdCode: addr.subDistrictLGDCode || null,
        addressLine1: addr.addressLine1 || null,
        pincode: addr.pincode || null,
        status: 'draft',
        rawFacility: res.data || facilityInformation
      });

      return { trackingId, facility: saved };
    },

    async updateFacilityAdditional({ trackingId, linkedProgramIds = {}, generalInformation = {} }) {
      if (!trackingId) {
        const err = new Error('trackingId is required.');
        err.status = 400;
        throw err;
      }
      const res = await callNhpr({
        path: '/v1.5/facility/additional-information',
        method: 'POST',
        body: { trackingId, linkedProgramIds, generalInformation },
        operationType: 'm4_hfr_additional_info'
      });

      const existing = await registryRepository.getFacilityByTrackingId(trackingId);
      await registryRepository.upsertFacility({
        trackingId,
        facilityName: existing?.facility_name || 'Draft Facility',
        status: 'additional_saved',
        rawFacility: res.data || { linkedProgramIds, generalInformation }
      });
      return { trackingId, status: 'additional_saved', response: res.data };
    },

    async updateFacilityDetailed({ trackingId, specialities = [], medicalInfrastructure = {} }) {
      if (!trackingId) {
        const err = new Error('trackingId is required.');
        err.status = 400;
        throw err;
      }
      const res = await callNhpr({
        path: '/v1.5/facility/detailed-information',
        method: 'POST',
        body: { trackingId, specialities, medicalInfrastructure },
        operationType: 'm4_hfr_detailed_info'
      });

      const existing = await registryRepository.getFacilityByTrackingId(trackingId);
      await registryRepository.upsertFacility({
        trackingId,
        facilityName: existing?.facility_name || 'Draft Facility',
        status: 'detailed_saved',
        rawFacility: res.data || { specialities, medicalInfrastructure }
      });
      return { trackingId, status: 'detailed_saved', response: res.data };
    },

    async submitFacility({ authSessionId, trackingId, sourceOfInformation = 'HRP_SUB_1', sourceUniqueID = '', facilitySuperUser = '', verifierToken = '' }) {
      if (!authSessionId || !trackingId) {
        const err = new Error('authSessionId and trackingId are required.');
        err.status = 400;
        throw err;
      }
      const session = await registryRepository.getAuthSessionById(authSessionId);
      if (!session?.hpr_token) {
        const err = new Error('Valid HPR session with hprToken is required to submit facility.');
        err.status = 400;
        err.code = 'HPR_TOKEN_REQUIRED';
        throw err;
      }

      const res = await callNhpr({
        path: '/v1.5/facility/submit-facility',
        method: 'POST',
        headers: {
          'x-hprid-auth': session.hpr_token,
          ...(verifierToken ? { 'x-hprid-auth-verifier': verifierToken } : {})
        },
        body: {
          trackingId,
          sourceOfInformation,
          sourceUniqueID,
          facilitySuperUser
        },
        operationType: 'm4_hfr_submit'
      });

      const existing = await registryRepository.getFacilityByTrackingId(trackingId);
      const facilityId = res.data?.facilityId || existing?.facility_id || null;
      const saved = await registryRepository.upsertFacility({
        trackingId,
        facilityId,
        facilityName: existing?.facility_name || 'Submitted Facility',
        status: 'submitted',
        rawFacility: res.data || {}
      });

      return { trackingId, facilityId, facility: saved };
    },

    async linkProfessionalToFacility({ hprIdNumber, facilityId, roleAtFacility = 'Practitioner' }) {
      const cleanHpid = normalizeHpid(hprIdNumber);
      if (!isValidHpid(cleanHpid)) {
        const err = new Error('Invalid HPID format (expected 14 digits).');
        err.status = 400;
        err.code = 'INVALID_HPID_FORMAT';
        throw err;
      }
      if (!isValidFacilityId(facilityId)) {
        const err = new Error('Invalid Facility ID format (expected 12 characters starting with "IN").');
        err.status = 400;
        err.code = 'INVALID_FACILITY_ID_FORMAT';
        throw err;
      }

      const prof = await registryRepository.getProfessionalByHpid(cleanHpid);
      if (!prof) {
        const err = new Error(`HPR professional "${cleanHpid}" not found in CHIP registry.`);
        err.status = 404;
        throw err;
      }
      const fac = await registryRepository.getFacilityById(facilityId);
      if (!fac) {
        const err = new Error(`HFR facility "${facilityId}" not found in CHIP registry.`);
        err.status = 404;
        throw err;
      }

      const link = await registryRepository.linkProfessionalToFacility({
        hprIdNumber: cleanHpid,
        facilityId,
        roleAtFacility
      });
      return { link };
    },

    async linkFacilityToBridges({ facilityId, facilityName, services }) {
      if (!isValidFacilityId(facilityId)) {
        const err = new Error('Invalid Facility ID format (expected 12 characters starting with "IN").');
        err.status = 400;
        err.code = 'INVALID_FACILITY_ID_FORMAT';
        throw err;
      }
      if (!Array.isArray(services) || services.length === 0) {
        const err = new Error('At least one bridge service entry (HIP or HIU) is required.');
        err.status = 400;
        throw err;
      }

      const hrpPayload = [];
      const seenHipNames = new Set();
      for (const s of services) {
        const bridgeId = s.bridgeId || config.abdm.bridgeId;
        if (!bridgeId || bridgeId === 'YOUR_SANDBOX_BRIDGE_ID') {
          const err = new Error('bridgeId (or ABDM_BRIDGE_ID in .env) is required.');
          err.status = 400;
          err.code = 'BRIDGE_ID_NOT_CONFIGURED';
          throw err;
        }
        if (!isValidBridgeHipName(s.hipName)) {
          const err = new Error(
            `Invalid hipName "${s.hipName}": must be 1–15 alphanumeric/space characters with no special characters.`
          );
          err.status = 400;
          err.code = 'INVALID_BRIDGE_HIP_NAME';
          throw err;
        }
        if (seenHipNames.has(s.hipName.toLowerCase())) {
          const err = new Error(`Duplicate hipName "${s.hipName}" on the same facility.`);
          err.status = 400;
          err.code = 'DUPLICATE_BRIDGE_HIP_NAME';
          throw err;
        }
        seenHipNames.add(s.hipName.toLowerCase());

        if (s.type !== 'HIP' && s.type !== 'HIU') {
          const err = new Error(`Invalid bridge service type "${s.type}". Expected "HIP" or "HIU".`);
          err.status = 400;
          throw err;
        }

        hrpPayload.push({
          bridgeId,
          hipName: s.hipName.trim(),
          type: s.type,
          active: s.active !== false
        });
      }

      const facility = await registryRepository.getFacilityById(facilityId);
      if (facility && facility.status !== 'submitted' && facility.status !== 'verified') {
        const err = new Error(
          `Facility "${facilityId}" is in "${facility.status}" status. Submit the facility before linking bridges.`
        );
        err.status = 400;
        err.code = 'FACILITY_NOT_SUBMITTED';
        throw err;
      }

      const effectiveFacilityName = facilityName || facility?.facility_name;
      if (!effectiveFacilityName) {
        const err = new Error('facilityName is required.');
        err.status = 400;
        throw err;
      }

      const res = await callNhpr({
        path: '/v1/bridges/MutipleHRPAddUpdateServices',
        method: 'POST',
        body: {
          facilityId,
          facilityName: effectiveFacilityName,
          HRP: hrpPayload
        },
        operationType: 'm4_bridge_linkage'
      });

      // Ensure facility row exists if linking an externally-registered HFR facility
      if (!facility) {
        await registryRepository.upsertFacility({
          facilityId,
          facilityName: effectiveFacilityName,
          status: 'verified',
          rawFacility: { source: 'external_hfr' }
        });
      }

      const linkedRows = [];
      for (const item of hrpPayload) {
        const row = await registryRepository.upsertFacilityBridgeLink({
          facilityId,
          bridgeId: item.bridgeId,
          hipName: item.hipName,
          serviceType: item.type,
          active: item.active,
          status: 'linked'
        });
        linkedRows.push(row);
      }

      return { facilityId, linkedRows, registryResponse: res.data };
    }
  };
}
