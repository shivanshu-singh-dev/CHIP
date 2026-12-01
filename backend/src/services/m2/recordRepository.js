import crypto from 'node:crypto';

export function createM2RecordRepository(pool) {
  function assertPool() {
    if (!pool) {
      const err = new Error('PostgreSQL is not configured.');
      err.status = 503;
      err.code = 'DB_NOT_CONFIGURED';
      throw err;
    }
  }

  return {
    async getChildById(childId) {
      assertPool();
      const res = await pool.query(
        `SELECT c.*, gcl.guardian_id, gcl.relationship, gcl.nominee_role,
                g.full_name AS guardian_name,
                g.preferred_abha_address AS guardian_abha_address, g.mobile_masked AS guardian_mobile
         FROM children c
         LEFT JOIN guardian_child_links gcl ON gcl.child_id = c.id AND gcl.is_primary = TRUE
         LEFT JOIN guardians g ON g.id = gcl.guardian_id
         WHERE c.id = $1`,
        [childId]
      );
      return res.rows[0] || null;
    },

    async listChildrenForM2(actor = null) {
      assertPool();
      const params = [];
      let whereClause = '';
      if (actor && actor.role !== 'admin' && actor.operatorId) {
        params.push(actor.operatorId);
        whereClause = `WHERE (c.created_by_operator_id IS NULL OR c.created_by_operator_id = $1)`;
      }
      const res = await pool.query(
        `SELECT c.id, c.chip_patient_code, c.full_name, c.date_of_birth, c.gender,
                c.child_abha_number, c.child_abha_address, c.abha_status, c.abha_verified,
                c.created_at, g.id AS guardian_id, g.full_name AS guardian_name,
                g.preferred_abha_address AS guardian_abha_address,
                gcl.relationship AS guardian_relationship,
                gcl.nominee_role AS guardian_nominee_role,
                g.kyc_verified AS guardian_kyc_verified
         FROM children c
         LEFT JOIN guardian_child_links gcl ON gcl.child_id = c.id AND gcl.is_primary = TRUE
         LEFT JOIN guardians g ON g.id = gcl.guardian_id
         ${whereClause}
         ORDER BY c.created_at DESC`,
        params
      );
      return res.rows;
    },

    async createCareContextAndRecord({
      childId,
      careContextId,
      careContextReference,
      careContextDisplay,
      patientReference,
      hiType,
      visitDate,
      facilityId,
      title,
      recordedAt,
      practitionerName,
      organizationName,
      clinicalData,
      fhirBundle,
      fhirProfile,
      validationSummary,
      bundleSha256,
      createdByOperatorId = null
    }) {
      assertPool();
      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        let careContext;
        if (careContextId) {
          const existing = await client.query(
            `SELECT * FROM care_contexts WHERE id = $1 AND child_id = $2`,
            [careContextId, childId]
          );
          if (!existing.rows[0]) {
            const err = new Error('Care context not found for child.');
            err.status = 404;
            throw err;
          }
          careContext = existing.rows[0];
        } else {
          const refNumber =
            careContextReference ||
            `CC-${hiType.slice(0, 3).toUpperCase()}-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
          const ccRes = await client.query(
            `INSERT INTO care_contexts (
              child_id, reference_number, patient_reference, display, hi_type, visit_date, facility_id
            ) VALUES ($1, $2, $3, $4, $5, $6, $7)
            RETURNING *`,
            [
              childId,
              refNumber,
              patientReference,
              careContextDisplay,
              hiType,
              visitDate || new Date().toISOString(),
              facilityId
            ]
          );
          careContext = ccRes.rows[0];
        }

        const recRes = await client.query(
          `INSERT INTO health_records (
            care_context_id, child_id, hi_type, title, recorded_at,
            practitioner_name, organization_name, clinical_data,
            fhir_bundle, fhir_profile, fhir_valid, validation_summary, bundle_sha256, created_by_operator_id
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10, $11, $12::jsonb, $13, $14)
          RETURNING *`,
          [
            careContext.id,
            childId,
            hiType,
            title,
            recordedAt || new Date().toISOString(),
            practitionerName,
            organizationName,
            JSON.stringify(clinicalData || {}),
            JSON.stringify(fhirBundle),
            fhirProfile,
            true,
            JSON.stringify(validationSummary || {}),
            bundleSha256,
            createdByOperatorId || null
          ]
        );

        await client.query('COMMIT');
        return { careContext, healthRecord: recRes.rows[0] };
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },

    async listCareContexts({ childId, linkStatus } = {}, actor = null) {
      assertPool();
      const conditions = [];
      const params = [];
      if (childId) {
        params.push(childId);
        conditions.push(`cc.child_id = $${params.length}`);
      }
      if (linkStatus) {
        params.push(linkStatus);
        conditions.push(`cc.link_status = $${params.length}`);
      }
      if (actor && actor.role !== 'admin' && actor.operatorId) {
        params.push(actor.operatorId);
        conditions.push(`(c.created_by_operator_id IS NULL OR c.created_by_operator_id = $${params.length})`);
      }
      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const res = await pool.query(
        `SELECT cc.*, c.full_name AS child_name, c.child_abha_number,
                COUNT(hr.id)::int AS record_count
         FROM care_contexts cc
         JOIN children c ON c.id = cc.child_id
         LEFT JOIN health_records hr ON hr.care_context_id = cc.id
         ${whereClause}
         GROUP BY cc.id, c.full_name, c.child_abha_number
         ORDER BY cc.created_at DESC`,
        params
      );
      return res.rows;
    },

    async listHealthRecords({ childId, careContextId } = {}, actor = null) {
      assertPool();
      const conditions = [];
      const params = [];
      if (childId) {
        params.push(childId);
        conditions.push(`hr.child_id = $${params.length}`);
      }
      if (careContextId) {
        params.push(careContextId);
        conditions.push(`hr.care_context_id = $${params.length}`);
      }
      if (actor && actor.role !== 'admin' && actor.operatorId) {
        params.push(actor.operatorId);
        conditions.push(
          `(COALESCE(hr.created_by_operator_id, c.created_by_operator_id) IS NULL OR COALESCE(hr.created_by_operator_id, c.created_by_operator_id) = $${params.length})`
        );
      }
      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const res = await pool.query(
        `SELECT hr.id, hr.care_context_id, hr.child_id, hr.hi_type, hr.title, hr.recorded_at,
                hr.practitioner_name, hr.organization_name, hr.fhir_profile, hr.fhir_valid,
                hr.validation_summary, hr.bundle_sha256, hr.created_at,
                cc.reference_number AS care_context_reference, cc.display AS care_context_display,
                cc.link_status, c.full_name AS child_name
         FROM health_records hr
         JOIN care_contexts cc ON cc.id = hr.care_context_id
         JOIN children c ON c.id = hr.child_id
         ${whereClause}
         ORDER BY hr.created_at DESC`,
        params
      );
      return res.rows;
    },

    async getHealthRecordById(recordId) {
      assertPool();
      const res = await pool.query(
        `SELECT hr.*, cc.reference_number AS care_context_reference, cc.display AS care_context_display,
                cc.link_status, c.full_name AS child_name,
                COALESCE(hr.created_by_operator_id, c.created_by_operator_id) AS owner_operator_id
         FROM health_records hr
         JOIN care_contexts cc ON cc.id = hr.care_context_id
         JOIN children c ON c.id = hr.child_id
         WHERE hr.id = $1`,
        [recordId]
      );
      return res.rows[0] || null;
    },

    async getCareContextsByReferences(referenceNumbers) {
      assertPool();
      const res = await pool.query(
        `SELECT cc.*, c.full_name AS child_name
         FROM care_contexts cc
         JOIN children c ON c.id = cc.child_id
         WHERE cc.reference_number = ANY($1::text[])`,
        [referenceNumbers]
      );
      return res.rows;
    },

    async getHealthRecordsForTransfer({ careContextRefs, dateFrom, dateTo, hiTypes = null }) {
      assertPool();
      const params = [careContextRefs];
      let extraClause = '';
      if (dateFrom) {
        params.push(dateFrom);
        extraClause += ` AND hr.recorded_at >= $${params.length}`;
      }
      if (dateTo) {
        params.push(dateTo);
        extraClause += ` AND hr.recorded_at <= $${params.length}`;
      }
      if (Array.isArray(hiTypes) && hiTypes.length > 0) {
        params.push(hiTypes);
        extraClause += ` AND hr.hi_type = ANY($${params.length}::text[])`;
      }
      const res = await pool.query(
        `SELECT hr.*, cc.reference_number AS care_context_reference
         FROM health_records hr
         JOIN care_contexts cc ON cc.id = hr.care_context_id
         WHERE cc.reference_number = ANY($1::text[])
         ${extraClause}
         ORDER BY hr.recorded_at ASC`,
        params
      );
      return res.rows;
    }
  };
}
