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

  async function upsertGuardianFromAbhaProfile({ profile, consentRecordId = null }) {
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
           verification_status, abha_status, profile_synced_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NOW())
         ON CONFLICT (abha_number) DO UPDATE SET
           preferred_abha_address = COALESCE(EXCLUDED.preferred_abha_address, guardians.preferred_abha_address),
           full_name = COALESCE(EXCLUDED.full_name, guardians.full_name),
           gender = COALESCE(EXCLUDED.gender, guardians.gender),
           date_of_birth = COALESCE(EXCLUDED.date_of_birth, guardians.date_of_birth),
           dob_raw = COALESCE(EXCLUDED.dob_raw, guardians.dob_raw),
           mobile_masked = COALESCE(EXCLUDED.mobile_masked, guardians.mobile_masked),
           abha_status = COALESCE(EXCLUDED.abha_status, guardians.abha_status),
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
          profile?.abhaStatus || null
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

  return {
    insertConsentRecord,
    upsertGuardianFromAbhaProfile,
    updateGuardianPreferredAddress
  };
}
