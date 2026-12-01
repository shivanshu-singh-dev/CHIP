import crypto from 'node:crypto';

/**
 * Lightweight PostgreSQL-backed outbox & retry tracker for mandatory ABDM M2/M3 outbound
 * acknowledgements and notifications. Never swallows failures silently.
 */
export function createOutboundOutbox({ dbPool = null } = {}) {
  async function insertOrGet({
    milestone,
    operationType,
    targetPath,
    requestId,
    correlationId = null,
    headersMeta = {},
    payload = {}
  }) {
    if (!dbPool) return null;
    await dbPool.query(
      `INSERT INTO abdm_outbound_notifications (
        milestone, operation_type, target_path, request_id, correlation_id,
        headers_meta, payload, status
      ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, 'pending')
      ON CONFLICT (request_id) DO NOTHING`,
      [
        milestone,
        operationType,
        targetPath,
        requestId,
        correlationId || null,
        JSON.stringify(headersMeta),
        JSON.stringify(payload)
      ]
    );
    const res = await dbPool.query(
      `SELECT * FROM abdm_outbound_notifications WHERE request_id = $1`,
      [requestId]
    );
    return res.rows[0] || null;
  }

  async function markSent(requestId) {
    if (!dbPool) return null;
    const res = await dbPool.query(
      `UPDATE abdm_outbound_notifications
       SET status = 'sent',
           attempts = attempts + 1,
           last_error = NULL,
           last_attempt_at = NOW(),
           sent_at = NOW(),
           updated_at = NOW()
       WHERE request_id = $1
       RETURNING *`,
      [requestId]
    );
    return res.rows[0] || null;
  }

  async function markFailed(requestId, errorMessage) {
    if (!dbPool) return null;
    const res = await dbPool.query(
      `UPDATE abdm_outbound_notifications
       SET status = 'failed',
           attempts = attempts + 1,
           last_error = $2,
           last_attempt_at = NOW(),
           updated_at = NOW()
       WHERE request_id = $1
       RETURNING *`,
      [requestId, String(errorMessage || 'Outbound notification failed').slice(0, 500)]
    );
    return res.rows[0] || null;
  }

  return {
    async recordAndSend({
      milestone,
      operationType,
      targetPath,
      requestId = crypto.randomUUID(),
      correlationId = null,
      headersMeta = {},
      payload = {},
      sendFn
    }) {
      const existing = await insertOrGet({
        milestone,
        operationType,
        targetPath,
        requestId,
        correlationId,
        headersMeta,
        payload
      });
      if (existing?.status === 'sent') {
        return { status: 'sent', requestId, alreadySent: true, error: null };
      }

      try {
        await sendFn(requestId);
        await markSent(requestId);
        return { status: 'sent', requestId, alreadySent: false, error: null };
      } catch (err) {
        const message = err?.message || 'Outbound ABDM request failed';
        await markFailed(requestId, message).catch(() => null);
        return { status: 'failed', requestId, alreadySent: false, error: message };
      }
    },

    async getByRequestId(requestId) {
      if (!dbPool) return null;
      const res = await dbPool.query(
        `SELECT * FROM abdm_outbound_notifications WHERE request_id = $1`,
        [requestId]
      );
      return res.rows[0] || null;
    },

    async listNotifications({ status = null, milestone = null } = {}) {
      if (!dbPool) return [];
      const conditions = [];
      const params = [];
      if (status) {
        params.push(status);
        conditions.push(`status = $${params.length}`);
      }
      if (milestone) {
        params.push(milestone);
        conditions.push(`milestone = $${params.length}`);
      }
      const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const res = await dbPool.query(
        `SELECT id, milestone, operation_type, target_path, request_id, correlation_id,
                headers_meta, payload, status, attempts, last_error, last_attempt_at, sent_at, created_at
         FROM abdm_outbound_notifications
         ${where}
         ORDER BY created_at DESC
         LIMIT 50`,
        params
      );
      return res.rows;
    },

    async retryNotification({ requestId, sendFn }) {
      const existing = await this.getByRequestId(requestId);
      if (!existing) {
        const err = new Error(`Outbound notification "${requestId}" not found.`);
        err.status = 404;
        throw err;
      }
      if (existing.status === 'sent') {
        return { status: 'sent', requestId, alreadySent: true };
      }
      try {
        await sendFn(existing);
        await markSent(requestId);
        return { status: 'sent', requestId, alreadySent: false };
      } catch (err) {
        await markFailed(requestId, err?.message || 'Retry failed').catch(() => null);
        throw err;
      }
    }
  };
}
