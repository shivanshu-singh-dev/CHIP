export function createHipRepository(pool) {
  function assertPool() {
    if (!pool) {
      const err = new Error('PostgreSQL is not configured.');
      err.status = 503;
      err.code = 'DB_NOT_CONFIGURED';
      throw err;
    }
  }

  return {
    async findActiveLinkToken({ abhaAddress, hipId }) {
      assertPool();
      const res = await pool.query(
        `SELECT * FROM hip_link_tokens
         WHERE abha_address = $1
           AND hip_id = $2
           AND status = 'active'
           AND link_token IS NOT NULL
           AND (expires_at IS NULL OR expires_at > NOW())
         ORDER BY created_at DESC
         LIMIT 1`,
        [abhaAddress, hipId]
      );
      return res.rows[0] || null;
    },

    async findRecentRefusedLinkToken({ abhaAddress, hipId, windowSeconds = 90 }) {
      assertPool();
      const safeWindow = Math.max(1, Math.min(Number.parseInt(windowSeconds, 10) || 90, 3600));
      const res = await pool.query(
        `SELECT * FROM hip_link_tokens
         WHERE abha_address = $1
           AND hip_id = $2
           AND status = 'refused'
           AND created_at >= NOW() - make_interval(secs => $3)
         ORDER BY created_at DESC
         LIMIT 1`,
        [abhaAddress, hipId, safeWindow]
      );
      return res.rows[0] || null;
    },

    async createLinkTokenRequest({ childId, abhaAddress, abhaNumber, hipId, requestId }) {
      assertPool();
      const res = await pool.query(
        `INSERT INTO hip_link_tokens (child_id, abha_address, abha_number, hip_id, request_id, status)
         VALUES ($1, $2, $3, $4, $5, 'pending')
         RETURNING *`,
        [childId || null, abhaAddress, abhaNumber || null, hipId, requestId]
      );
      return res.rows[0];
    },

    async updateLinkTokenOutcome({ requestId, status, linkToken, errorCode, errorMessage, expiresAt }) {
      assertPool();
      const res = await pool.query(
        `UPDATE hip_link_tokens
         SET status = $2,
             link_token = COALESCE($3, link_token),
             error_code = COALESCE($4, error_code),
             error_message = COALESCE($5, error_message),
             expires_at = COALESCE($6, expires_at),
             updated_at = NOW()
         WHERE request_id = $1
         RETURNING *`,
        [requestId, status, linkToken || null, errorCode || null, errorMessage || null, expiresAt || null]
      );
      return res.rows[0] || null;
    },

    async listLinkTokens() {
      assertPool();
      const res = await pool.query(
        `SELECT id, child_id, abha_address, hip_id, request_id, status, error_code, error_message,
                expires_at, created_at, updated_at,
                (link_token IS NOT NULL) AS has_token
         FROM hip_link_tokens
         ORDER BY created_at DESC
         LIMIT 50`
      );
      return res.rows;
    },

    async createLinkRequest({
      flowType,
      requestId,
      transactionId,
      linkRefNumber,
      abhaAddress,
      childId,
      careContextRefs,
      status = 'sent',
      otpCodeHash,
      otpExpiresAt = null
    }) {
      assertPool();
      const res = await pool.query(
        `INSERT INTO hip_link_requests (
          flow_type, request_id, transaction_id, link_ref_number,
          abha_address, child_id, care_context_refs, status, otp_code_hash, otp_expires_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10)
        RETURNING *`,
        [
          flowType,
          requestId,
          transactionId || null,
          linkRefNumber || null,
          abhaAddress || null,
          childId || null,
          JSON.stringify(careContextRefs || []),
          status,
          otpCodeHash || null,
          otpExpiresAt || null
        ]
      );
      return res.rows[0];
    },

    async verifyAndConsumeLinkOtp({ linkRefNumber, verifyHashFn }) {
      assertPool();
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const sel = await client.query(
          `SELECT * FROM hip_link_requests
           WHERE link_ref_number = $1
           ORDER BY created_at DESC
           LIMIT 1
           FOR UPDATE`,
          [linkRefNumber]
        );
        const row = sel.rows[0];
        if (!row) {
          await client.query('ROLLBACK');
          return { status: 'not_found' };
        }
        if (row.otp_consumed) {
          await client.query('ROLLBACK');
          return { status: 'already_used', row };
        }
        if (row.otp_expires_at && new Date(row.otp_expires_at).getTime() <= Date.now()) {
          await client.query(
            `UPDATE hip_link_requests SET otp_consumed = TRUE, updated_at = NOW() WHERE id = $1`,
            [row.id]
          );
          await client.query('COMMIT');
          return { status: 'expired', row };
        }
        if ((row.otp_attempts || 0) >= 5) {
          await client.query(
            `UPDATE hip_link_requests SET otp_consumed = TRUE, updated_at = NOW() WHERE id = $1`,
            [row.id]
          );
          await client.query('COMMIT');
          return { status: 'too_many_attempts', row };
        }

        const matched = Boolean(verifyHashFn(row.otp_code_hash));
        const nextAttempts = (row.otp_attempts || 0) + 1;
        await client.query(
          `UPDATE hip_link_requests
           SET otp_attempts = $2,
               otp_consumed = $3,
               updated_at = NOW()
           WHERE id = $1`,
          [row.id, nextAttempts, matched || nextAttempts >= 5]
        );
        await client.query('COMMIT');
        return {
          status: matched ? 'valid' : nextAttempts >= 5 ? 'too_many_attempts' : 'invalid',
          row,
          attemptsRemaining: Math.max(0, 5 - nextAttempts)
        };
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },

    async updateLinkRequest({ requestId, status, httpStatus, errorCode, errorMessage, callbackPayload }) {
      assertPool();
      const res = await pool.query(
        `UPDATE hip_link_requests
         SET status = $2,
             http_status = COALESCE($3, http_status),
             error_code = COALESCE($4, error_code),
             error_message = COALESCE($5, error_message),
             callback_payload = COALESCE($6::jsonb, callback_payload),
             updated_at = NOW()
         WHERE request_id = $1
         RETURNING *`,
        [
          requestId,
          status,
          httpStatus || null,
          errorCode || null,
          errorMessage || null,
          callbackPayload ? JSON.stringify(callbackPayload) : null
        ]
      );
      return res.rows[0] || null;
    },

    async getLinkRequestByRequestId(requestId) {
      assertPool();
      const res = await pool.query(`SELECT * FROM hip_link_requests WHERE request_id = $1`, [requestId]);
      return res.rows[0] || null;
    },

    async getLinkRequestByLinkRef(linkRefNumber) {
      assertPool();
      const res = await pool.query(
        `SELECT * FROM hip_link_requests WHERE link_ref_number = $1 ORDER BY created_at DESC LIMIT 1`,
        [linkRefNumber]
      );
      return res.rows[0] || null;
    },

    async listLinkRequests() {
      assertPool();
      const res = await pool.query(
        `SELECT hlr.id, hlr.flow_type, hlr.request_id, hlr.transaction_id, hlr.link_ref_number,
                hlr.abha_address, hlr.child_id, hlr.care_context_refs, hlr.status,
                hlr.http_status, hlr.error_code, hlr.error_message, hlr.created_at, hlr.updated_at,
                c.full_name AS child_name
         FROM hip_link_requests hlr
         LEFT JOIN children c ON c.id = hlr.child_id
         ORDER BY hlr.created_at DESC
         LIMIT 50`
      );
      return res.rows;
    },

    async updateCareContextsLinkStatus({ referenceNumbers, linkStatus, abhaAddress }) {
      assertPool();
      const res = await pool.query(
        `UPDATE care_contexts
         SET link_status = $2,
             linked_abha_address = COALESCE($3, linked_abha_address),
             linked_at = CASE WHEN $2 = 'linked' THEN NOW() ELSE linked_at END,
             updated_at = NOW()
         WHERE reference_number = ANY($1::text[])
         RETURNING *`,
        [referenceNumbers, linkStatus, abhaAddress || null]
      );
      return res.rows;
    },

    async findDiscoverableCareContexts({ abhaAddress, mobile, name }) {
      assertPool();
      // Match child by linked care_context ABHA address or guardian mobile/preferred ABHA + child name
      const params = [abhaAddress || '', mobile || '', name || ''];
      const res = await pool.query(
        `SELECT cc.*, c.full_name AS child_name, c.gender AS child_gender, c.date_of_birth, c.child_abha_number
         FROM care_contexts cc
         JOIN children c ON c.id = cc.child_id
         LEFT JOIN guardian_child_links gcl ON gcl.child_id = c.id AND gcl.is_primary = TRUE
         LEFT JOIN guardians g ON g.id = gcl.guardian_id
         WHERE cc.link_status = 'unlinked'
           AND (
             (cc.linked_abha_address IS NOT NULL AND LOWER(cc.linked_abha_address) = LOWER($1))
             OR ($2 <> '' AND g.mobile_masked = $2 AND ($3 = '' OR LOWER(c.full_name) LIKE '%' || LOWER($3) || '%'))
           )
         ORDER BY cc.created_at DESC`,
        params
      );
      return res.rows;
    },

    async upsertConsent({
      consentId,
      requestId,
      status,
      patientAbhaAddress,
      hipId,
      hiuId,
      hiTypes,
      careContextRefs,
      dateFrom,
      dateTo,
      dataEraseAt,
      rawDetail
    }) {
      assertPool();
      const res = await pool.query(
        `INSERT INTO hip_consents (
          consent_id, request_id, status, patient_abha_address, hip_id, hiu_id,
          hi_types, care_context_refs, date_from, date_to, data_erase_at, raw_detail, acknowledged_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10, $11, $12::jsonb, NOW())
        ON CONFLICT (consent_id) DO UPDATE SET
          status = EXCLUDED.status,
          request_id = COALESCE(EXCLUDED.request_id, hip_consents.request_id),
          raw_detail = EXCLUDED.raw_detail,
          acknowledged_at = NOW(),
          updated_at = NOW()
        RETURNING *`,
        [
          consentId,
          requestId || null,
          status,
          patientAbhaAddress,
          hipId,
          hiuId || null,
          JSON.stringify(hiTypes || []),
          JSON.stringify(careContextRefs || []),
          dateFrom || null,
          dateTo || null,
          dataEraseAt || null,
          JSON.stringify(rawDetail || {})
        ]
      );
      return res.rows[0];
    },

    async getConsentById(consentId) {
      assertPool();
      const res = await pool.query(`SELECT * FROM hip_consents WHERE consent_id = $1`, [consentId]);
      return res.rows[0] || null;
    },

    async listConsents() {
      assertPool();
      const res = await pool.query(`SELECT * FROM hip_consents ORDER BY created_at DESC LIMIT 50`);
      return res.rows;
    },

    async createDataRequest({ transactionId, requestId, consentId, dataPushUrl, dateFrom, dateTo, hiuKeyMaterial }) {
      assertPool();
      const res = await pool.query(
        `INSERT INTO hip_data_requests (
          transaction_id, request_id, consent_id, data_push_url, date_from, date_to, hiu_key_material, status
        ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, 'received')
        ON CONFLICT (transaction_id) DO NOTHING
        RETURNING *`,
        [
          transactionId,
          requestId,
          consentId,
          dataPushUrl,
          dateFrom || null,
          dateTo || null,
          JSON.stringify(hiuKeyMaterial || {})
        ]
      );
      return res.rows[0] || null;
    },

    async updateDataRequestStatus({ transactionId, status, careContextStatuses, errorCode, errorMessage }) {
      assertPool();
      const res = await pool.query(
        `UPDATE hip_data_requests
         SET status = $2,
             care_context_statuses = COALESCE($3::jsonb, care_context_statuses),
             error_code = COALESCE($4, error_code),
             error_message = COALESCE($5, error_message),
             acknowledged_at = CASE WHEN $2 = 'acknowledged' THEN NOW() ELSE acknowledged_at END,
             transferred_at = CASE WHEN $2 = 'transferred' THEN NOW() ELSE transferred_at END,
             updated_at = NOW()
         WHERE transaction_id = $1
         RETURNING *`,
        [
          transactionId,
          status,
          careContextStatuses ? JSON.stringify(careContextStatuses) : null,
          errorCode || null,
          errorMessage || null
        ]
      );
      return res.rows[0] || null;
    },

    async getDataRequestByTxnId(transactionId) {
      assertPool();
      const res = await pool.query(`SELECT * FROM hip_data_requests WHERE transaction_id = $1`, [transactionId]);
      return res.rows[0] || null;
    },

    async updateDataRequestNotifyOutcome({ transactionId, notifyStatus, notifyLastError = null }) {
      assertPool();
      const res = await pool.query(
        `UPDATE hip_data_requests
         SET notify_status = $2,
             notify_attempts = notify_attempts + 1,
             notify_last_error = $3,
             updated_at = NOW()
         WHERE transaction_id = $1
         RETURNING *`,
        [transactionId, notifyStatus, notifyLastError]
      );
      return res.rows[0] || null;
    },

    async listDataRequests() {
      assertPool();
      const res = await pool.query(
        `SELECT id, transaction_id, request_id, consent_id, data_push_url, date_from, date_to,
                status, care_context_statuses, error_code, error_message,
                notify_status, notify_attempts, notify_last_error,
                acknowledged_at, transferred_at, created_at
         FROM hip_data_requests
         ORDER BY created_at DESC
         LIMIT 50`
      );
      return res.rows;
    },

    async hasKnownOutboundRequestId(requestId) {
      if (!pool || !requestId) return false;
      const res = await pool.query(
        `SELECT 1 FROM abdm_transactions WHERE abdm_request_id::text = $1
         UNION ALL
         SELECT 1 FROM hip_link_requests WHERE request_id::text = $1
         UNION ALL
         SELECT 1 FROM hiu_consent_requests WHERE request_id::text = $1
         UNION ALL
         SELECT 1 FROM hiu_data_requests WHERE request_id::text = $1
         LIMIT 1`,
        [String(requestId)]
      );
      return Boolean(res.rows[0]);
    },

    async hasProcessedCallback({ path, requestId }) {
      if (!pool || !requestId) return false;
      const res = await pool.query(
        `SELECT 1 FROM abdm_callback_deliveries
         WHERE path = $1 AND request_id = $2 AND processed_status = 'processed'
         LIMIT 1`,
        [path, requestId]
      );
      return Boolean(res.rows[0]);
    },

    async recordCallbackDelivery({ path, requestId, hipId, authPresent, headerSummary, processedStatus, rejectionReason }) {
      if (!pool) return null;
      const res = await pool.query(
        `INSERT INTO abdm_callback_deliveries (
          path, request_id, hip_id, auth_present, header_summary, processed_status, rejection_reason
        ) VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)
        RETURNING *`,
        [
          path,
          requestId || null,
          hipId || null,
          Boolean(authPresent),
          JSON.stringify(headerSummary || {}),
          processedStatus,
          rejectionReason || null
        ]
      );
      return res.rows[0];
    },

    async listCallbackDeliveries() {
      assertPool();
      const res = await pool.query(
        `SELECT id, path, request_id, hip_id, auth_present, header_summary, processed_status, rejection_reason, created_at
         FROM abdm_callback_deliveries
         ORDER BY created_at DESC
         LIMIT 50`
      );
      return res.rows;
    }
  };
}
