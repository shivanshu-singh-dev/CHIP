export function createHiuRepository(pool) {
  function assertPool() {
    if (!pool) {
      const err = new Error('PostgreSQL is not configured.');
      err.status = 503;
      err.code = 'DB_NOT_CONFIGURED';
      throw err;
    }
  }

  return {
    async createConsentRequest({
      childId,
      patientAbhaAddress,
      hipId,
      hiuId,
      requesterName,
      purposeCode,
      purposeText,
      hiTypes,
      dateFrom,
      dateTo,
      requestExpiry,
      consentExpiry = null,
      dataEraseAt = null,
      requestId,
      createdByOperatorId = null
    }) {
      assertPool();
      const res = await pool.query(
        `INSERT INTO hiu_consent_requests (
          child_id, patient_abha_address, hip_id, hiu_id, requester_name,
          purpose_code, purpose_text, hi_types, date_from, date_to, request_expiry,
          consent_expiry, data_erase_at, request_id, consent_status, tx_status, created_by_operator_id
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12, $13, $14, 'REQUESTED', 'sent', $15)
        RETURNING *`,
        [
          childId || null,
          patientAbhaAddress,
          hipId || null,
          hiuId,
          requesterName,
          purposeCode,
          purposeText,
          JSON.stringify(hiTypes),
          dateFrom,
          dateTo,
          requestExpiry,
          consentExpiry || dataEraseAt || requestExpiry,
          dataEraseAt || consentExpiry || requestExpiry,
          requestId,
          createdByOperatorId || null
        ]
      );
      return res.rows[0];
    },

    async updateConsentRequestInitOutcome({ requestId, consentRequestId, txStatus, errorCode, errorMessage }) {
      assertPool();
      const res = await pool.query(
        `UPDATE hiu_consent_requests
         SET consent_request_id = COALESCE($2, consent_request_id),
             tx_status = $3,
             error_code = COALESCE($4, error_code),
             error_message = COALESCE($5, error_message),
             updated_at = NOW()
         WHERE request_id = $1
         RETURNING *`,
        [requestId, consentRequestId || null, txStatus, errorCode || null, errorMessage || null]
      );
      return res.rows[0] || null;
    },

    async updateConsentRequestStatus({ consentRequestId, consentStatus }) {
      assertPool();
      const res = await pool.query(
        `UPDATE hiu_consent_requests
         SET consent_status = $2,
             status_updated_at = NOW(),
             updated_at = NOW()
         WHERE consent_request_id = $1
         RETURNING *`,
        [consentRequestId, consentStatus]
      );
      return res.rows[0] || null;
    },

    async getConsentRequestByAbdmId(consentRequestId) {
      assertPool();
      const res = await pool.query(
        `SELECT * FROM hiu_consent_requests WHERE consent_request_id = $1`,
        [consentRequestId]
      );
      return res.rows[0] || null;
    },

    async listConsentRequests(actor = null) {
      assertPool();
      const params = [];
      let whereClause = '';
      if (actor && actor.role !== 'admin' && actor.operatorId) {
        params.push(actor.operatorId);
        whereClause = `WHERE (cr.created_by_operator_id IS NULL OR cr.created_by_operator_id = $1)`;
      }
      const res = await pool.query(
        `SELECT cr.*, c.full_name AS child_name
         FROM hiu_consent_requests cr
         LEFT JOIN children c ON c.id = cr.child_id
         ${whereClause}
         ORDER BY cr.created_at DESC
         LIMIT 50`,
        params
      );
      return res.rows;
    },

    async upsertConsentArtefact({
      artefactId,
      consentRequestId,
      childId,
      patientAbhaAddress,
      hipId,
      hiuId,
      purposeCode,
      status = 'GRANTED',
      hiTypes,
      careContexts,
      dateFrom,
      dateTo,
      dataEraseAt,
      rawArtefact,
      fetchRequestId,
      fetchedAt
    }) {
      assertPool();
      const res = await pool.query(
        `INSERT INTO hiu_consent_artefacts (
          artefact_id, consent_request_id, child_id, patient_abha_address, hip_id, hiu_id,
          purpose_code, status, hi_types, care_contexts, date_from, date_to, data_erase_at,
          raw_artefact, fetch_request_id, fetched_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11, $12, $13, $14::jsonb, $15, $16)
        ON CONFLICT (artefact_id) DO UPDATE SET
          consent_request_id = COALESCE(EXCLUDED.consent_request_id, hiu_consent_artefacts.consent_request_id),
          child_id = COALESCE(EXCLUDED.child_id, hiu_consent_artefacts.child_id),
          patient_abha_address = COALESCE(EXCLUDED.patient_abha_address, hiu_consent_artefacts.patient_abha_address),
          hip_id = COALESCE(EXCLUDED.hip_id, hiu_consent_artefacts.hip_id),
          hiu_id = COALESCE(EXCLUDED.hiu_id, hiu_consent_artefacts.hiu_id),
          purpose_code = COALESCE(EXCLUDED.purpose_code, hiu_consent_artefacts.purpose_code),
          status = EXCLUDED.status,
          hi_types = CASE WHEN jsonb_array_length(EXCLUDED.hi_types) > 0 THEN EXCLUDED.hi_types ELSE hiu_consent_artefacts.hi_types END,
          care_contexts = CASE WHEN jsonb_array_length(EXCLUDED.care_contexts) > 0 THEN EXCLUDED.care_contexts ELSE hiu_consent_artefacts.care_contexts END,
          date_from = COALESCE(EXCLUDED.date_from, hiu_consent_artefacts.date_from),
          date_to = COALESCE(EXCLUDED.date_to, hiu_consent_artefacts.date_to),
          data_erase_at = COALESCE(EXCLUDED.data_erase_at, hiu_consent_artefacts.data_erase_at),
          raw_artefact = COALESCE(EXCLUDED.raw_artefact, hiu_consent_artefacts.raw_artefact),
          fetch_request_id = COALESCE(EXCLUDED.fetch_request_id, hiu_consent_artefacts.fetch_request_id),
          fetched_at = COALESCE(EXCLUDED.fetched_at, hiu_consent_artefacts.fetched_at),
          updated_at = NOW()
        RETURNING *`,
        [
          artefactId,
          consentRequestId || null,
          childId || null,
          patientAbhaAddress || null,
          hipId || null,
          hiuId || null,
          purposeCode || null,
          status,
          JSON.stringify(hiTypes || []),
          JSON.stringify(careContexts || []),
          dateFrom || null,
          dateTo || null,
          dataEraseAt || null,
          rawArtefact ? JSON.stringify(rawArtefact) : null,
          fetchRequestId || null,
          fetchedAt || null
        ]
      );
      return res.rows[0];
    },

    async updateArtefactsStatusByConsentRequest({ consentRequestId, status }) {
      assertPool();
      const res = await pool.query(
        `UPDATE hiu_consent_artefacts
         SET status = $2, updated_at = NOW()
         WHERE consent_request_id = $1
         RETURNING *`,
        [consentRequestId, status]
      );
      return res.rows;
    },

    async getArtefactById(artefactId) {
      assertPool();
      const res = await pool.query(`SELECT * FROM hiu_consent_artefacts WHERE artefact_id = $1`, [artefactId]);
      return res.rows[0] || null;
    },

    async listArtefacts() {
      assertPool();
      const res = await pool.query(
        `SELECT a.id, a.artefact_id, a.consent_request_id, a.child_id, a.patient_abha_address,
                a.hip_id, a.hiu_id, a.purpose_code, a.status, a.hi_types, a.care_contexts,
                a.date_from, a.date_to, a.data_erase_at, a.fetched_at, a.created_at,
                c.full_name AS child_name
         FROM hiu_consent_artefacts a
         LEFT JOIN children c ON c.id = a.child_id
         ORDER BY a.created_at DESC
         LIMIT 50`
      );
      return res.rows;
    },

    async createDataRequest({
      artefactId,
      childId,
      requestId,
      dataPushUrl,
      dateFrom,
      dateTo,
      ephemeralPublicKey,
      ephemeralPrivateKeyPem,
      hiuNonce,
      keyExpiry = null
    }) {
      assertPool();
      const res = await pool.query(
        `INSERT INTO hiu_data_requests (
          artefact_id, child_id, request_id, data_push_url, date_from, date_to,
          ephemeral_public_key, ephemeral_private_key_pem, hiu_nonce, key_expiry, tx_status
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'sent')
        RETURNING *`,
        [
          artefactId,
          childId || null,
          requestId,
          dataPushUrl,
          dateFrom,
          dateTo,
          ephemeralPublicKey,
          ephemeralPrivateKeyPem,
          hiuNonce,
          keyExpiry || null
        ]
      );
      return res.rows[0];
    },

    async updateDataRequestByRequestId({ requestId, transactionId, txStatus, errorCode, errorMessage }) {
      assertPool();
      const res = await pool.query(
        `UPDATE hiu_data_requests
         SET transaction_id = COALESCE($2, transaction_id),
             tx_status = $3,
             error_code = COALESCE($4, error_code),
             error_message = COALESCE($5, error_message),
             updated_at = NOW()
         WHERE request_id = $1
         RETURNING *`,
        [requestId, transactionId || null, txStatus, errorCode || null, errorMessage || null]
      );
      return res.rows[0] || null;
    },

    async updateDataRequestByTxnId({
      transactionId,
      txStatus,
      receiptNotifiedAt,
      errorCode,
      errorMessage,
      careContextStatuses = null,
      stageStatus = null
    }) {
      assertPool();
      const res = await pool.query(
        `UPDATE hiu_data_requests
         SET tx_status = $2,
             receipt_notified_at = COALESCE($3, receipt_notified_at),
             error_code = COALESCE($4, error_code),
             error_message = COALESCE($5, error_message),
             care_context_statuses = COALESCE($6::jsonb, care_context_statuses),
             stage_status = COALESCE($7::jsonb, stage_status),
             updated_at = NOW()
         WHERE transaction_id = $1
         RETURNING *`,
        [
          transactionId,
          txStatus,
          receiptNotifiedAt || null,
          errorCode || null,
          errorMessage || null,
          careContextStatuses ? JSON.stringify(careContextStatuses) : null,
          stageStatus ? JSON.stringify(stageStatus) : null
        ]
      );
      return res.rows[0] || null;
    },

    async getDataRequestByTxnId(transactionId) {
      assertPool();
      const res = await pool.query(`SELECT * FROM hiu_data_requests WHERE transaction_id = $1`, [transactionId]);
      return res.rows[0] || null;
    },

    async updateDataRequestNotifyOutcome({ transactionId, notifyStatus, notifyLastError = null, txStatus = null, receiptNotifiedAt = null }) {
      assertPool();
      const res = await pool.query(
        `UPDATE hiu_data_requests
         SET notify_status = $2,
             notify_attempts = notify_attempts + 1,
             notify_last_error = $3,
             tx_status = COALESCE($4, tx_status),
             receipt_notified_at = COALESCE($5, receipt_notified_at),
             updated_at = NOW()
         WHERE transaction_id = $1
         RETURNING *`,
        [transactionId, notifyStatus, notifyLastError, txStatus, receiptNotifiedAt]
      );
      return res.rows[0] || null;
    },

    async eraseEphemeralPrivateKey(transactionId) {
      assertPool();
      await pool.query(
        `UPDATE hiu_data_requests
         SET ephemeral_private_key_pem = '[ERASED]',
             updated_at = NOW()
         WHERE transaction_id = $1`,
        [transactionId]
      );
    },

    async cleanupExpiredData() {
      assertPool();
      const startedAt = new Date();
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        // Never erase records while transfer processing or required receipt-notify retries are still pending.
        const recRes = await client.query(
          `UPDATE hiu_received_records rr
           SET fhir_bundle = '{}'::jsonb,
               erased_at = NOW()
           FROM hiu_consent_artefacts a, hiu_data_requests dr
           WHERE rr.artefact_id = a.artefact_id
             AND rr.hiu_data_request_id = dr.id
             AND rr.erased_at IS NULL
             AND a.data_erase_at IS NOT NULL
             AND a.data_erase_at <= NOW()
             AND dr.tx_status NOT IN ('sent', 'accepted_waiting', 'acknowledged', 'data_received', 'decrypted')
             AND dr.notify_status <> 'failed'
           RETURNING rr.id`
        );
        const keyRes = await client.query(
          `UPDATE hiu_data_requests dr
           SET ephemeral_private_key_pem = '[ERASED]',
               updated_at = NOW()
           FROM hiu_consent_artefacts a
           WHERE dr.artefact_id = a.artefact_id
             AND dr.ephemeral_private_key_pem <> '[ERASED]'
             AND (
               (a.data_erase_at IS NOT NULL AND a.data_erase_at <= NOW())
               OR (dr.key_expiry IS NOT NULL AND dr.key_expiry <= NOW())
             )
             AND dr.tx_status NOT IN ('sent', 'accepted_waiting', 'acknowledged', 'data_received', 'decrypted')
             AND dr.notify_status <> 'failed'
           RETURNING dr.id`
        );
        const artRes = await client.query(
          `UPDATE hiu_consent_artefacts a
           SET status = 'EXPIRED',
               raw_artefact = NULL,
               updated_at = NOW()
           WHERE a.data_erase_at IS NOT NULL
             AND a.data_erase_at <= NOW()
             AND (a.status = 'GRANTED' OR a.raw_artefact IS NOT NULL)
             AND NOT EXISTS (
               SELECT 1 FROM hiu_data_requests dr
               WHERE dr.artefact_id = a.artefact_id
                 AND (dr.tx_status IN ('sent', 'accepted_waiting', 'acknowledged', 'data_received', 'decrypted') OR dr.notify_status = 'failed')
             )
           RETURNING a.id`
        );
        const reqRes = await client.query(
          `UPDATE hiu_consent_requests
           SET consent_status = 'EXPIRED',
               status_updated_at = NOW(),
               updated_at = NOW()
           WHERE consent_status IN ('REQUESTED', 'GRANTED')
             AND COALESCE(data_erase_at, consent_expiry) IS NOT NULL
             AND COALESCE(data_erase_at, consent_expiry) <= NOW()
           RETURNING id`
        );

        const summary = {
          erasedRecordsCount: recRes.rowCount || 0,
          erasedKeysCount: keyRes.rowCount || 0,
          expiredArtefactsCount: artRes.rowCount || 0,
          expiredRequestsCount: reqRes.rowCount || 0
        };

        await client.query(
          `INSERT INTO retention_cleanup_runs (
             started_at, completed_at, status,
             erased_records_count, erased_keys_count, expired_artefacts_count, expired_requests_count
           ) VALUES ($1, NOW(), 'completed', $2, $3, $4, $5)`,
          [
            startedAt.toISOString(),
            summary.erasedRecordsCount,
            summary.erasedKeysCount,
            summary.expiredArtefactsCount,
            summary.expiredRequestsCount
          ]
        );
        await client.query('COMMIT');
        return summary;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => null);
        // Record failure outcome outside rolled-back transaction (sanitized, no PHI/IDs).
        await pool
          .query(
            `INSERT INTO retention_cleanup_runs (started_at, completed_at, status, error_message)
             VALUES ($1, NOW(), 'failed', $2)`,
            [startedAt.toISOString(), String(err.message || 'Retention cleanup failed').slice(0, 240)]
          )
          .catch(() => null);
        throw err;
      } finally {
        client.release();
      }
    },

    async listDataRequests() {
      assertPool();
      const res = await pool.query(
        `SELECT dr.id, dr.artefact_id, dr.child_id, dr.request_id, dr.transaction_id, dr.data_push_url,
                dr.date_from, dr.date_to, dr.tx_status, dr.error_code, dr.error_message,
                dr.notify_status, dr.notify_attempts, dr.notify_last_error,
                dr.receipt_notified_at, dr.created_at,
                c.full_name AS child_name
         FROM hiu_data_requests dr
         LEFT JOIN children c ON c.id = dr.child_id
         ORDER BY dr.created_at DESC
         LIMIT 50`
      );
      return res.rows;
    },

    async insertReceivedRecord({
      hiuDataRequestId,
      transactionId,
      artefactId,
      childId,
      careContextReference,
      hiType,
      supportedHiType,
      fhirBundle,
      fhirValid,
      validationSummary,
      bundleSha256,
      checksumVerified,
      createdByOperatorId = null
    }) {
      assertPool();
      const res = await pool.query(
        `INSERT INTO hiu_received_records (
          hiu_data_request_id, transaction_id, artefact_id, child_id,
          care_context_reference, hi_type, supported_hi_type, fhir_bundle,
          fhir_valid, validation_summary, bundle_sha256, checksum_verified, created_by_operator_id
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10::jsonb, $11, $12, $13)
        ON CONFLICT (transaction_id, care_context_reference, bundle_sha256) DO NOTHING
        RETURNING *`,
        [
          hiuDataRequestId,
          transactionId,
          artefactId,
          childId || null,
          careContextReference,
          hiType,
          Boolean(supportedHiType),
          JSON.stringify(fhirBundle),
          Boolean(fhirValid),
          JSON.stringify(validationSummary || {}),
          bundleSha256,
          Boolean(checksumVerified),
          createdByOperatorId || null
        ]
      );
      return res.rows[0] || null;
    },

    async listReceivedRecords({ childId, transactionId } = {}, actor = null) {
      assertPool();
      const conditions = [];
      const params = [];
      if (childId) {
        params.push(childId);
        conditions.push(`rr.child_id = $${params.length}`);
      }
      if (transactionId) {
        params.push(transactionId);
        conditions.push(`rr.transaction_id = $${params.length}`);
      }
      if (actor && actor.role !== 'admin' && actor.operatorId) {
        params.push(actor.operatorId);
        conditions.push(
          `(COALESCE(rr.created_by_operator_id, c.created_by_operator_id, hcr.created_by_operator_id) IS NULL OR COALESCE(rr.created_by_operator_id, c.created_by_operator_id, hcr.created_by_operator_id) = $${params.length})`
        );
      }
      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const res = await pool.query(
        `SELECT rr.id, rr.hiu_data_request_id, rr.transaction_id, rr.artefact_id, rr.child_id,
                rr.care_context_reference, rr.hi_type, rr.supported_hi_type, rr.fhir_valid,
                rr.validation_summary, rr.bundle_sha256, rr.checksum_verified, rr.received_at, rr.erased_at,
                c.full_name AS child_name
         FROM hiu_received_records rr
         LEFT JOIN children c ON c.id = rr.child_id
         LEFT JOIN hiu_consent_artefacts a ON a.artefact_id = rr.artefact_id
         LEFT JOIN hiu_consent_requests hcr ON hcr.consent_request_id = a.consent_request_id
         ${whereClause}
         ORDER BY rr.received_at DESC
         LIMIT 50`,
        params
      );
      return res.rows;
    },

    async getReceivedRecordById(id) {
      assertPool();
      const res = await pool.query(
        `SELECT rr.*, c.full_name AS child_name,
                COALESCE(rr.created_by_operator_id, c.created_by_operator_id, hcr.created_by_operator_id) AS owner_operator_id
         FROM hiu_received_records rr
         LEFT JOIN children c ON c.id = rr.child_id
         LEFT JOIN hiu_consent_artefacts a ON a.artefact_id = rr.artefact_id
         LEFT JOIN hiu_consent_requests hcr ON hcr.consent_request_id = a.consent_request_id
         WHERE rr.id = $1`,
        [id]
      );
      return res.rows[0] || null;
    }
  };
}
