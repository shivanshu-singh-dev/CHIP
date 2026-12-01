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

  async function upsertGuardianFromAbhaProfile({ profile, consentRecordId = null, createdByOperatorId = null }) {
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
      const guardianId = crypto.randomUUID();
      const upsertRes = await client.query(
        `INSERT INTO guardians (
           id, abha_number, preferred_abha_address, full_name, gender,
           date_of_birth, dob_raw, mobile_masked, kyc_verified,
           verification_status, abha_status, profile_synced_at, created_by_operator_id
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NOW(), $12)
         ON CONFLICT (abha_number) DO UPDATE SET
           preferred_abha_address = COALESCE(EXCLUDED.preferred_abha_address, guardians.preferred_abha_address),
           full_name = COALESCE(EXCLUDED.full_name, guardians.full_name),
           gender = COALESCE(EXCLUDED.gender, guardians.gender),
           date_of_birth = COALESCE(EXCLUDED.date_of_birth, guardians.date_of_birth),
           dob_raw = COALESCE(EXCLUDED.dob_raw, guardians.dob_raw),
           mobile_masked = COALESCE(EXCLUDED.mobile_masked, guardians.mobile_masked),
           abha_status = COALESCE(EXCLUDED.abha_status, guardians.abha_status),
           created_by_operator_id = COALESCE(guardians.created_by_operator_id, EXCLUDED.created_by_operator_id),
           profile_synced_at = NOW(),
           updated_at = NOW()
         RETURNING id, abha_number, preferred_abha_address, full_name`,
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

      const saved = upsertRes.rows[0];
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
              date_of_birth, dob_raw, mobile_masked, kyc_verified,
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
              c.child_abha_number, gcl.relationship, gcl.is_primary, gcl.created_at AS linked_at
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
        relationship: c.relationship,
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

  return {
    insertConsentRecord,
    upsertGuardianFromAbhaProfile,
    updateGuardianPreferredAddress,
    getGuardianWithChildren,
    registerOrLinkChildToGuardian
  };
}
