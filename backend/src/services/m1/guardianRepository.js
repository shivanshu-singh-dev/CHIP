import crypto from 'node:crypto';

/**
 * Parses common ABDM date formats (`DD-MM-YYYY`, `D-M-YYYY`, `YYYY-MM-DD`) into ISO `YYYY-MM-DD`.
 * Returns null if ambiguous/partial so PostgreSQL DATE insertion never throws on dob variations.
 */
export function parseDobToIsoDate(dobRaw) {
  if (!dobRaw || typeof dobRaw !== 'string') {
    return null;
  }
  const trimmed = dobRaw.trim();
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (isoMatch) {
    return trimmed;
  }

  const dmyMatch = /^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(trimmed);
  if (dmyMatch) {
    const day = dmyMatch[1].padStart(2, '0');
    const month = dmyMatch[2].padStart(2, '0');
    const year = dmyMatch[3];
    return `${year}-${month}-${day}`;
  }

  return null;
}

function buildFullName(profile) {
  if (profile?.name && typeof profile.name === 'string' && profile.name.trim()) {
    return profile.name.trim();
  }
  return [profile?.firstName, profile?.middleName, profile?.lastName]
    .filter((part) => typeof part === 'string' && part.trim())
    .join(' ')
    .trim() || null;
}

/**
 * PostgreSQL persistence repository for M1 consent audit records and guardian identities.
 */
export function createGuardianRepository({ dbPool = null, logger = null } = {}) {
  async function insertConsentRecord({
    abdmTxnId,
    consentCode,
    consentVersion,
    integratorClassification,
    operatorName,
    beneficiaryName,
    declarationsAccepted
  }) {
    const id = crypto.randomUUID();
    if (!dbPool) {
      return { id, persisted: false };
    }

    await dbPool.query(
      `INSERT INTO consent_records
        (id, abdm_txn_id, consent_code, consent_version, integrator_classification, operator_name, beneficiary_name, declarations_accepted)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        id,
        abdmTxnId,
        consentCode,
        consentVersion,
        integratorClassification,
        operatorName || null,
        beneficiaryName || null,
        JSON.stringify(declarationsAccepted || {})
      ]
    );
    return { id, persisted: true };
  }

  async function upsertGuardianChipAccount({
    fullName,
    mobileNumber,
    mobileMasked,
    email = null,
    createdByOperatorId = null
  }) {
    if (!dbPool) {
      return {
        id: crypto.randomUUID(),
        fullName: fullName || null,
        mobileMasked: mobileMasked || null,
        mobileVerified: true,
        chipAccountStatus: 'active',
        abhaLinked: false,
        abhaNumber: null,
        preferredAbhaAddress: null,
        persisted: false
      };
    }

    const guardianId = crypto.randomUUID();
    const res = await dbPool.query(
      `INSERT INTO guardians (
         id, full_name, mobile_number, mobile_masked, mobile_verified, mobile_verified_at,
         email, chip_account_status, abha_linked, created_by_operator_id
       )
       VALUES ($1, $2, $3, $4, TRUE, NOW(), $5, 'active', FALSE, $6)
       ON CONFLICT (mobile_number) DO UPDATE SET
         full_name = COALESCE(EXCLUDED.full_name, guardians.full_name),
         mobile_masked = COALESCE(EXCLUDED.mobile_masked, guardians.mobile_masked),
         mobile_verified = TRUE,
         mobile_verified_at = COALESCE(guardians.mobile_verified_at, NOW()),
         email = COALESCE(EXCLUDED.email, guardians.email),
         chip_account_status = 'active',
         created_by_operator_id = COALESCE(guardians.created_by_operator_id, EXCLUDED.created_by_operator_id),
         updated_at = NOW()
       RETURNING id, full_name, mobile_masked, mobile_verified, email, chip_account_status,
                 abha_linked, abha_number, preferred_abha_address, date_of_birth, gender, kyc_verified`,
      [guardianId, fullName || null, mobileNumber, mobileMasked, email || null, createdByOperatorId || null]
    );

    const row = res.rows[0];
    return {
      id: row.id,
      fullName: row.full_name,
      mobileMasked: row.mobile_masked,
      mobileVerified: row.mobile_verified,
      email: row.email,
      chipAccountStatus: row.chip_account_status,
      abhaLinked: Boolean(row.abha_linked || row.abha_number),
      abhaNumber: row.abha_number,
      preferredAbhaAddress: row.preferred_abha_address,
      dateOfBirth: row.date_of_birth,
      gender: row.gender,
      kycVerified: row.kyc_verified,
      persisted: true
    };
  }

  async function findGuardianByMobile(mobileNumber) {
    if (!dbPool || !mobileNumber) {
      return null;
    }
    const res = await dbPool.query(
      `SELECT id, full_name, mobile_masked, mobile_verified, email, chip_account_status,
              abha_linked, abha_number, preferred_abha_address, date_of_birth, gender,
              kyc_verified, verification_status, abha_status, created_by_operator_id
       FROM guardians
       WHERE mobile_number = $1
       LIMIT 1`,
      [mobileNumber]
    );
    if (res.rows.length === 0) return null;
    const g = res.rows[0];
    return {
      id: g.id,
      fullName: g.full_name,
      mobileMasked: g.mobile_masked,
      mobileVerified: g.mobile_verified,
      email: g.email,
      chipAccountStatus: g.chip_account_status,
      abhaLinked: Boolean(g.abha_linked || g.abha_number),
      abhaNumber: g.abha_number,
      preferredAbhaAddress: g.preferred_abha_address,
      dateOfBirth: g.date_of_birth,
      gender: g.gender,
      kycVerified: g.kyc_verified,
      verificationStatus: g.verification_status,
      abhaStatus: g.abha_status,
      createdByOperatorId: g.created_by_operator_id || null
    };
  }

  async function markGuardianRecoveryVerified(guardianId) {
    if (!dbPool || !guardianId) return;
    await dbPool.query(
      `UPDATE guardians SET recovery_verified_at = NOW(), updated_at = NOW() WHERE id = $1`,
      [guardianId]
    );
  }

  async function upsertGuardianFromAbhaProfile({
    profile,
    consentRecordId = null,
    createdByOperatorId = null,
    guardianId: targetGuardianId = null
  }) {
    const abhaNumber = profile?.ABHANumber || profile?.healthIdNumber || null;
    if (!abhaNumber) {
      throw new Error('ABHA profile did not include ABHANumber.');
    }

    const phrList = Array.isArray(profile?.phrAddress) ? profile.phrAddress : [];
    const preferredAbhaAddress =
      profile?.preferredAbhaAddress || (phrList.length > 0 ? phrList[0] : null);
    const fullName = buildFullName(profile);
    const dobRaw = profile?.dob ? String(profile.dob) : null;
    const dateOfBirth = parseDobToIsoDate(dobRaw);

    if (!dbPool) {
      return {
        id: crypto.randomUUID(),
        abhaNumber,
        preferredAbhaAddress,
        fullName,
        persisted: false
      };
    }

    const client = await dbPool.connect();
    try {
      await client.query('BEGIN');
      let saved = null;

      if (targetGuardianId) {
        const conflictCheck = await client.query(
          `SELECT id FROM guardians WHERE abha_number = $1 AND id <> $2 LIMIT 1`,
          [abhaNumber, targetGuardianId]
        );
        if (conflictCheck.rows.length > 0) {
          const err = new Error('This ABHA number is already linked to a different parent account.');
          err.code = 'ABHA_ALREADY_LINKED_TO_OTHER_GUARDIAN';
          throw err;
        }
        const updateRes = await client.query(
          `UPDATE guardians
           SET abha_number = $2,
               preferred_abha_address = COALESCE($3, preferred_abha_address),
               full_name = COALESCE($4, full_name),
               gender = COALESCE($5, gender),
               date_of_birth = COALESCE($6, date_of_birth),
               dob_raw = COALESCE($7, dob_raw),
               mobile_masked = COALESCE(mobile_masked, $8),
               kyc_verified = $9,
               verification_status = COALESCE($10, verification_status),
               abha_status = COALESCE($11, abha_status),
               abha_linked = TRUE,
               abha_linked_at = COALESCE(abha_linked_at, NOW()),
               profile_synced_at = NOW(),
               updated_at = NOW()
           WHERE id = $1
           RETURNING id, abha_number, preferred_abha_address, full_name, abha_linked`,
          [
            targetGuardianId,
            abhaNumber,
            preferredAbhaAddress,
            fullName,
            profile?.gender || null,
            dateOfBirth,
            dobRaw,
            profile?.mobile || null,
            Boolean(profile?.kycVerified),
            profile?.verificationStatus || null,
            profile?.abhaStatus || null
          ]
        );
        if (updateRes.rows.length === 0) {
          const err = new Error('Guardian account not found.');
          err.code = 'GUARDIAN_NOT_FOUND';
          throw err;
        }
        saved = updateRes.rows[0];
      } else {
        const guardianId = crypto.randomUUID();
        const upsertRes = await client.query(
          `INSERT INTO guardians (
             id, abha_number, preferred_abha_address, full_name, gender,
             date_of_birth, dob_raw, mobile_masked, kyc_verified,
             verification_status, abha_status, abha_linked, abha_linked_at,
             profile_synced_at, created_by_operator_id
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, TRUE, NOW(), NOW(), $12)
           ON CONFLICT (abha_number) DO UPDATE SET
             preferred_abha_address = COALESCE(EXCLUDED.preferred_abha_address, guardians.preferred_abha_address),
             full_name = COALESCE(EXCLUDED.full_name, guardians.full_name),
             gender = COALESCE(EXCLUDED.gender, guardians.gender),
             date_of_birth = COALESCE(EXCLUDED.date_of_birth, guardians.date_of_birth),
             dob_raw = COALESCE(EXCLUDED.dob_raw, guardians.dob_raw),
             mobile_masked = COALESCE(guardians.mobile_masked, EXCLUDED.mobile_masked),
             abha_status = COALESCE(EXCLUDED.abha_status, guardians.abha_status),
             abha_linked = TRUE,
             abha_linked_at = COALESCE(guardians.abha_linked_at, NOW()),
             created_by_operator_id = COALESCE(guardians.created_by_operator_id, EXCLUDED.created_by_operator_id),
             profile_synced_at = NOW(),
             updated_at = NOW()
           RETURNING id, abha_number, preferred_abha_address, full_name, abha_linked`,
          [
            guardianId,
            abhaNumber,
            preferredAbhaAddress,
            fullName,
            profile?.gender || null,
            dateOfBirth,
            dobRaw,
            profile?.mobile || null,
            Boolean(profile?.kycVerified),
            profile?.verificationStatus || null,
            profile?.abhaStatus || null,
            createdByOperatorId || null
          ]
        );
        saved = upsertRes.rows[0];
      }
      if (consentRecordId) {
        await client.query(
          `UPDATE consent_records SET guardian_id = $1 WHERE id = $2`,
          [saved.id, consentRecordId]
        );
      }

      await client.query('COMMIT');
      return {
        id: saved.id,
        abhaNumber: saved.abha_number,
        preferredAbhaAddress: saved.preferred_abha_address,
        fullName: saved.full_name,
        persisted: true
      };
    } catch (err) {
      await client.query('ROLLBACK');
      logger?.error('Failed to upsert guardian ABHA profile', { code: err?.code });
      throw err;
    } finally {
      client.release();
    }
  }

  async function updateGuardianPreferredAddress({ guardianId, preferredAbhaAddress }) {
    if (!dbPool || !guardianId || !preferredAbhaAddress) {
      return;
    }
    await dbPool.query(
      `UPDATE guardians
       SET preferred_abha_address = $2,
           updated_at = NOW()
       WHERE id = $1`,
      [guardianId, preferredAbhaAddress]
    );
  }

  async function getGuardianWithChildren(guardianId) {
    if (!dbPool) {
      return null;
    }

    const guardianRes = await dbPool.query(
      `SELECT id, abha_number, preferred_abha_address, full_name, gender,
              date_of_birth, dob_raw, mobile_masked, mobile_verified, chip_account_status,
              email, abha_linked, abha_linked_at, kyc_verified,
              verification_status, abha_status, profile_synced_at, created_at,
              created_by_operator_id
       FROM guardians
       WHERE id = $1`,
      [guardianId]
    );
    if (guardianRes.rows.length === 0) {
      return null;
    }

    const childrenRes = await dbPool.query(
      `SELECT c.id, c.chip_patient_code, c.full_name, c.date_of_birth, c.gender,
              c.child_abha_number, c.child_abha_address, c.abha_status, c.abha_verified,
              c.abha_linked_at, c.abha_verification_method, c.blood_group,
              gcl.relationship, gcl.nominee_role, gcl.verification_status,
              gcl.consent_status, gcl.is_primary, gcl.created_at AS linked_at
       FROM guardian_child_links gcl
       JOIN children c ON c.id = gcl.child_id
       WHERE gcl.guardian_id = $1
       ORDER BY c.created_at DESC`,
      [guardianId]
    );

    const g = guardianRes.rows[0];
    return {
      guardian: {
        id: g.id,
        abhaNumber: g.abha_number,
        preferredAbhaAddress: g.preferred_abha_address,
        fullName: g.full_name,
        gender: g.gender,
        dateOfBirth: g.date_of_birth,
        dobRaw: g.dob_raw,
        mobileMasked: g.mobile_masked,
        mobileVerified: Boolean(g.mobile_verified),
        chipAccountStatus: g.chip_account_status || 'active',
        email: g.email || null,
        abhaLinked: Boolean(g.abha_linked || g.abha_number),
        abhaLinkedAt: g.abha_linked_at || null,
        kycVerified: g.kyc_verified,
        verificationStatus: g.verification_status,
        abhaStatus: g.abha_status,
        profileSyncedAt: g.profile_synced_at,
        createdByOperatorId: g.created_by_operator_id || null
      },
      children: childrenRes.rows.map((c) => ({
        id: c.id,
        chipPatientCode: c.chip_patient_code,
        fullName: c.full_name,
        dateOfBirth: c.date_of_birth,
        gender: c.gender,
        childAbhaNumber: c.child_abha_number,
        childAbhaAddress: c.child_abha_address || null,
        abhaStatus: c.abha_status || 'not_linked',
        abhaVerified: Boolean(c.abha_verified),
        abhaLinkedAt: c.abha_linked_at || null,
        abhaVerificationMethod: c.abha_verification_method || null,
        bloodGroup: c.blood_group || null,
        relationship: c.relationship,
        nomineeRole: c.nominee_role || 'nominee_guardian',
        relationshipVerificationStatus: c.verification_status || 'unverified',
        consentStatus: c.consent_status || 'pending',
        isPrimary: c.is_primary,
        linkedAt: c.linked_at
      }))
    };
  }

  async function registerOrLinkChildToGuardian({
    guardianId,
    chipPatientCode = null,
    fullName,
    dateOfBirth,
    gender,
    relationship = 'parent_guardian',
    createdByOperatorId = null
  }) {
    if (!dbPool) {
      const generatedCode =
        chipPatientCode || `CHIP-CH-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
      return {
        guardianId,
        child: {
          id: crypto.randomUUID(),
          chipPatientCode: generatedCode,
          fullName,
          dateOfBirth,
          gender,
          childAbhaNumber: null,
          relationship
        },
        created: true,
        persisted: false
      };
    }

    const client = await dbPool.connect();
    try {
      await client.query('BEGIN');

      const guardianCheck = await client.query('SELECT id, created_by_operator_id FROM guardians WHERE id = $1', [
        guardianId
      ]);
      if (guardianCheck.rows.length === 0) {
        await client.query('ROLLBACK');
        return { guardianNotFound: true };
      }
      const ownerId = guardianCheck.rows[0].created_by_operator_id;
      if (createdByOperatorId && ownerId && ownerId !== createdByOperatorId) {
        await client.query('ROLLBACK');
        return { guardianForbidden: true };
      }

      let childRow = null;
      let created = false;

      if (chipPatientCode) {
        const byCode = await client.query(
          `SELECT id, chip_patient_code, full_name, date_of_birth, gender, child_abha_number
           FROM children
           WHERE chip_patient_code = $1`,
          [chipPatientCode]
        );
        if (byCode.rows.length > 0) {
          childRow = byCode.rows[0];
        }
      } else {
        const existingLinked = await client.query(
          `SELECT c.id, c.chip_patient_code, c.full_name, c.date_of_birth, c.gender, c.child_abha_number
           FROM guardian_child_links gcl
           JOIN children c ON c.id = gcl.child_id
           WHERE gcl.guardian_id = $1
             AND LOWER(c.full_name) = LOWER($2)
             AND c.date_of_birth = $3::date
             AND c.gender = $4
           LIMIT 1`,
          [guardianId, fullName, dateOfBirth, gender]
        );
        if (existingLinked.rows.length > 0) {
          childRow = existingLinked.rows[0];
        }
      }

      if (!childRow) {
        const newChildId = crypto.randomUUID();
        const code =
          chipPatientCode || `CHIP-CH-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
        const inserted = await client.query(
          `INSERT INTO children (id, chip_patient_code, full_name, date_of_birth, gender, child_abha_number, created_by_operator_id)
           VALUES ($1, $2, $3, $4::date, $5, NULL, $6)
           RETURNING id, chip_patient_code, full_name, date_of_birth, gender, child_abha_number`,
          [newChildId, code, fullName, dateOfBirth, gender, createdByOperatorId || null]
        );
        childRow = inserted.rows[0];
        created = true;
      }

      const linkId = crypto.randomUUID();
      await client.query(
        `INSERT INTO guardian_child_links (id, guardian_id, child_id, relationship, is_primary)
         VALUES ($1, $2, $3, $4, TRUE)
         ON CONFLICT (guardian_id, child_id) DO NOTHING`,
        [linkId, guardianId, childRow.id, relationship]
      );

      await client.query('COMMIT');
      return {
        guardianId,
        child: {
          id: childRow.id,
          chipPatientCode: childRow.chip_patient_code,
          fullName: childRow.full_name,
          dateOfBirth: childRow.date_of_birth,
          gender: childRow.gender,
          childAbhaNumber: childRow.child_abha_number,
          relationship
        },
        created,
        persisted: true
      };
    } catch (err) {
      await client.query('ROLLBACK');
      logger?.error('Failed to register or link child to guardian', { code: err?.code });
      throw err;
    } finally {
      client.release();
    }
  }

  async function registerChildIndependent({
    guardianId = null,
    chipPatientCode = null,
    fullName,
    dateOfBirth,
    gender,
    relationship = 'parent_guardian',
    nomineeRole = 'nominee_guardian',
    parentConsent = false,
    bloodGroup = null,
    notes = null,
    createdByOperatorId = null
  }) {
    if (!dbPool) {
      const generatedCode =
        chipPatientCode || `CHIP-CH-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
      return {
        guardianId,
        child: {
          id: crypto.randomUUID(),
          chipPatientCode: generatedCode,
          fullName,
          dateOfBirth,
          gender,
          childAbhaNumber: null,
          childAbhaAddress: null,
          abhaStatus: 'not_linked',
          abhaVerified: false,
          bloodGroup: bloodGroup || null,
          notes: notes || null,
          relationship: guardianId ? relationship : null,
          nomineeRole: guardianId ? nomineeRole : null
        },
        created: true,
        persisted: false
      };
    }

    const client = await dbPool.connect();
    try {
      await client.query('BEGIN');
      let guardianVerified = false;
      if (guardianId) {
        const gRes = await client.query(
          `SELECT id, mobile_verified, abha_linked, created_by_operator_id FROM guardians WHERE id = $1`,
          [guardianId]
        );
        if (gRes.rows.length === 0) {
          await client.query('ROLLBACK');
          return { guardianNotFound: true };
        }
        const gRow = gRes.rows[0];
        if (createdByOperatorId && gRow.created_by_operator_id && gRow.created_by_operator_id !== createdByOperatorId) {
          await client.query('ROLLBACK');
          return { guardianForbidden: true };
        }
        guardianVerified = Boolean(gRow.mobile_verified || gRow.abha_linked);
      }

      const newChildId = crypto.randomUUID();
      const code = chipPatientCode || `CHIP-CH-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
      const inserted = await client.query(
        `INSERT INTO children (
           id, chip_patient_code, full_name, date_of_birth, gender,
           child_abha_number, child_abha_address, abha_status, abha_verified,
           blood_group, notes, created_by_operator_id
         )
         VALUES ($1, $2, $3, $4::date, $5, NULL, NULL, 'not_linked', FALSE, $6, $7, $8)
         RETURNING id, chip_patient_code, full_name, date_of_birth, gender,
                   child_abha_number, child_abha_address, abha_status, abha_verified,
                   blood_group, notes`,
        [newChildId, code, fullName, dateOfBirth, gender, bloodGroup || null, notes || null, createdByOperatorId || null]
      );
      const childRow = inserted.rows[0];

      if (guardianId) {
        const linkId = crypto.randomUUID();
        const verificationStatus = guardianVerified ? 'verified' : 'unverified';
        const consentStatus = parentConsent ? 'granted' : 'pending';
        await client.query(
          `INSERT INTO guardian_child_links (
             id, guardian_id, child_id, relationship, nominee_role,
             verification_status, consent_status, is_primary, verified_at
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE, $8)
           ON CONFLICT (guardian_id, child_id) DO NOTHING`,
          [
            linkId,
            guardianId,
            childRow.id,
            relationship,
            nomineeRole,
            verificationStatus,
            consentStatus,
            guardianVerified ? new Date().toISOString() : null
          ]
        );
      }

      await client.query('COMMIT');
      return {
        guardianId,
        child: {
          id: childRow.id,
          chipPatientCode: childRow.chip_patient_code,
          fullName: childRow.full_name,
          dateOfBirth: childRow.date_of_birth,
          gender: childRow.gender,
          childAbhaNumber: null,
          childAbhaAddress: null,
          abhaStatus: childRow.abha_status,
          abhaVerified: Boolean(childRow.abha_verified),
          bloodGroup: childRow.blood_group || null,
          notes: childRow.notes || null,
          relationship: guardianId ? relationship : null,
          nomineeRole: guardianId ? nomineeRole : null
        },
        created: true,
        persisted: true
      };
    } catch (err) {
      await client.query('ROLLBACK');
      logger?.error('Failed to register child independently', { code: err?.code });
      throw err;
    } finally {
      client.release();
    }
  }

  async function linkGuardianToChild({
    childId,
    guardianId,
    relationship = 'parent_guardian',
    nomineeRole = 'secondary_guardian',
    isPrimary = false,
    parentConsent = false
  }) {
    if (!dbPool) {
      return { childId, guardianId, relationship, nomineeRole, isPrimary, persisted: false };
    }
    const client = await dbPool.connect();
    try {
      await client.query('BEGIN');
      const childCheck = await client.query(`SELECT id FROM children WHERE id = $1`, [childId]);
      if (childCheck.rows.length === 0) {
        await client.query('ROLLBACK');
        return { childNotFound: true };
      }
      const gCheck = await client.query(
        `SELECT id, mobile_verified, abha_linked FROM guardians WHERE id = $1`,
        [guardianId]
      );
      if (gCheck.rows.length === 0) {
        await client.query('ROLLBACK');
        return { guardianNotFound: true };
      }
      const gRow = gCheck.rows[0];
      const verified = Boolean(gRow.mobile_verified || gRow.abha_linked);
      const linkId = crypto.randomUUID();
      await client.query(
        `INSERT INTO guardian_child_links (
           id, guardian_id, child_id, relationship, nominee_role,
           verification_status, consent_status, is_primary, verified_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (guardian_id, child_id) DO UPDATE SET
           relationship = EXCLUDED.relationship,
           nominee_role = EXCLUDED.nominee_role,
           verification_status = EXCLUDED.verification_status,
           consent_status = CASE
             WHEN EXCLUDED.consent_status = 'granted' THEN 'granted'
             ELSE guardian_child_links.consent_status
           END,
           is_primary = EXCLUDED.is_primary,
           verified_at = COALESCE(guardian_child_links.verified_at, EXCLUDED.verified_at),
           updated_at = NOW()`,
        [
          linkId,
          guardianId,
          childId,
          relationship,
          nomineeRole,
          verified ? 'verified' : 'unverified',
          parentConsent ? 'granted' : 'pending',
          Boolean(isPrimary),
          verified ? new Date().toISOString() : null
        ]
      );
      await client.query('COMMIT');
      return {
        childId,
        guardianId,
        relationship,
        nomineeRole,
        verificationStatus: verified ? 'verified' : 'unverified',
        consentStatus: parentConsent ? 'granted' : 'pending',
        isPrimary: Boolean(isPrimary),
        persisted: true
      };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async function getChildWithGuardians(childId) {
    if (!dbPool) return null;
    const cRes = await dbPool.query(
      `SELECT id, chip_patient_code, full_name, date_of_birth, gender,
              child_abha_number, child_abha_address, abha_status, abha_verified,
              abha_linked_at, abha_verification_method, blood_group, notes,
              created_by_operator_id, created_at
       FROM children
       WHERE id = $1`,
      [childId]
    );
    if (cRes.rows.length === 0) return null;
    const c = cRes.rows[0];
    const gRes = await dbPool.query(
      `SELECT g.id, g.full_name, g.mobile_masked, g.mobile_verified, g.abha_linked,
              gcl.relationship, gcl.nominee_role, gcl.verification_status,
              gcl.consent_status, gcl.is_primary, gcl.created_at AS linked_at
       FROM guardian_child_links gcl
       JOIN guardians g ON g.id = gcl.guardian_id
       WHERE gcl.child_id = $1
       ORDER BY gcl.is_primary DESC, gcl.created_at ASC`,
      [childId]
    );
    return {
      child: {
        id: c.id,
        chipPatientCode: c.chip_patient_code,
        fullName: c.full_name,
        dateOfBirth: c.date_of_birth,
        gender: c.gender,
        childAbhaNumber: c.child_abha_number,
        childAbhaAddress: c.child_abha_address || null,
        abhaStatus: c.abha_status || 'not_linked',
        abhaVerified: Boolean(c.abha_verified),
        abhaLinkedAt: c.abha_linked_at || null,
        abhaVerificationMethod: c.abha_verification_method || null,
        bloodGroup: c.blood_group || null,
        notes: c.notes || null,
        createdByOperatorId: c.created_by_operator_id || null
      },
      guardians: gRes.rows.map((g) => ({
        id: g.id,
        fullName: g.full_name,
        mobileMasked: g.mobile_masked,
        mobileVerified: Boolean(g.mobile_verified),
        abhaLinked: Boolean(g.abha_linked),
        relationship: g.relationship,
        nomineeRole: g.nominee_role,
        verificationStatus: g.verification_status,
        consentStatus: g.consent_status,
        isPrimary: g.is_primary,
        linkedAt: g.linked_at
      }))
    };
  }

  async function updateChildAbhaLinkage({
    childId,
    childAbhaNumber,
    childAbhaAddress = null,
    abhaStatus = 'linked',
    abhaVerified = true,
    verificationMethod
  }) {
    if (!dbPool) {
      return {
        childId,
        childAbhaNumber,
        childAbhaAddress,
        abhaStatus,
        abhaVerified,
        verificationMethod,
        persisted: false
      };
    }
    const client = await dbPool.connect();
    try {
      await client.query('BEGIN');
      // Guard: never allow a guardian's ABHA number or ABHA address to be copied onto a child
      const guardianMatch = await client.query(
        `SELECT id FROM guardians
         WHERE ($1::text IS NOT NULL AND abha_number = $1)
            OR ($2::text IS NOT NULL AND LOWER(preferred_abha_address) = LOWER($2))
         LIMIT 1`,
        [childAbhaNumber || null, childAbhaAddress || null]
      );
      if (guardianMatch.rows.length > 0) {
        const err = new Error('Guardian ABHA cannot be assigned to a child patient record.');
        err.code = 'GUARDIAN_CHILD_ABHA_MISMATCH';
        throw err;
      }

      if (childAbhaNumber) {
        const duplicateChild = await client.query(
          `SELECT id FROM children WHERE child_abha_number = $1 AND id <> $2 LIMIT 1`,
          [childAbhaNumber, childId]
        );
        if (duplicateChild.rows.length > 0) {
          const err = new Error('This ABHA number is already linked to another child patient record.');
          err.code = 'TAGGING_UNIQUEPATIENTID_UNIQUEABHANUMBER';
          throw err;
        }
      }

      const res = await client.query(
        `UPDATE children
         SET child_abha_number = COALESCE($2, child_abha_number),
             child_abha_address = COALESCE($3, child_abha_address),
             abha_status = $4,
             abha_verified = $5,
             abha_linked_at = CASE WHEN $5 = TRUE THEN COALESCE(abha_linked_at, NOW()) ELSE abha_linked_at END,
             abha_verification_method = $6,
             updated_at = NOW()
         WHERE id = $1
         RETURNING id, chip_patient_code, full_name, child_abha_number, child_abha_address,
                   abha_status, abha_verified, abha_linked_at, abha_verification_method`,
        [childId, childAbhaNumber || null, childAbhaAddress || null, abhaStatus, Boolean(abhaVerified), verificationMethod || null]
      );
      if (res.rows.length === 0) {
        await client.query('ROLLBACK');
        return { childNotFound: true };
      }
      await client.query('COMMIT');
      const row = res.rows[0];
      return {
        childId: row.id,
        chipPatientCode: row.chip_patient_code,
        fullName: row.full_name,
        childAbhaNumber: row.child_abha_number,
        childAbhaAddress: row.child_abha_address,
        abhaStatus: row.abha_status,
        abhaVerified: row.abha_verified,
        abhaLinkedAt: row.abha_linked_at,
        verificationMethod: row.abha_verification_method,
        persisted: true
      };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async function markChildAbhaUnavailable(childId) {
    if (!dbPool || !childId) return;
    await dbPool.query(
      `UPDATE children
       SET abha_status = 'unavailable',
           updated_at = NOW()
       WHERE id = $1
         AND abha_verified = FALSE
         AND child_abha_number IS NULL`,
      [childId]
    );
  }

  async function listGuardians(actor = null) {
    if (!dbPool) return [];
    const params = [];
    let whereClause = '';
    if (actor && actor.role !== 'admin' && actor.operatorId) {
      params.push(actor.operatorId);
      whereClause = `WHERE (created_by_operator_id IS NULL OR created_by_operator_id = $1)`;
    }
    const res = await dbPool.query(
      `SELECT id, full_name, mobile_masked, mobile_verified, abha_linked, kyc_verified, created_at
       FROM guardians
       ${whereClause}
       ORDER BY created_at DESC`,
      params
    );
    return res.rows.map((g) => ({
      id: g.id,
      fullName: g.full_name || 'Parent / Guardian',
      mobileMasked: g.mobile_masked || null,
      mobileVerified: Boolean(g.mobile_verified),
      abhaLinked: Boolean(g.abha_linked),
      kycVerified: Boolean(g.kyc_verified)
    }));
  }

  return {
    insertConsentRecord,
    listGuardians,
    upsertGuardianChipAccount,
    findGuardianByMobile,
    markGuardianRecoveryVerified,
    upsertGuardianFromAbhaProfile,
    updateGuardianPreferredAddress,
    getGuardianWithChildren,
    registerOrLinkChildToGuardian,
    registerChildIndependent,
    linkGuardianToChild,
    getChildWithGuardians,
    updateChildAbhaLinkage,
    markChildAbhaUnavailable
  };
}
