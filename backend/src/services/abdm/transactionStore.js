import crypto from 'node:crypto';
import { sanitizeForLog } from '../../utils/logger.js';

/**
 * Records sanitized ABDM transaction metadata in PostgreSQL when a DB pool is available.
 * Never persists raw secrets, tokens, Aadhaar numbers, or OTPs.
 */
export function createTransactionStore({ dbPool = null, logger = null } = {}) {
  async function recordInitiated({
    requestId,
    operationType,
    milestone = 'M1',
    abdmTxnId = null,
    guardianId = null
  }) {
    const id = crypto.randomUUID();
    if (!dbPool) {
      return { id, persisted: false };
    }

    try {
      await dbPool.query(
        `INSERT INTO abdm_transactions
          (id, abdm_request_id, abdm_txn_id, milestone, operation_type, status, guardian_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [id, requestId, abdmTxnId, milestone, operationType, 'initiated', guardianId]
      );
      return { id, persisted: true };
    } catch (err) {
      logger?.warn('Failed to persist initiated ABDM transaction', {
        requestId,
        operationType,
        code: err?.code
      });
      return { id, persisted: false };
    }
  }

  async function recordOutcome({
    id,
    status,
    httpStatus = null,
    abdmTxnId = null,
    errorCode = null,
    errorMessage = null
  }) {
    if (!dbPool || !id) {
      return;
    }

    const safeMessage = errorMessage ? sanitizeForLog(String(errorMessage)).slice(0, 500) : null;
    const completedAt = status === 'success' || status === 'failed' ? new Date() : null;

    try {
      await dbPool.query(
        `UPDATE abdm_transactions
         SET status = $2,
             http_status = $3,
             abdm_txn_id = COALESCE($4, abdm_txn_id),
             error_code = $5,
             error_message = $6,
             completed_at = COALESCE($7, completed_at),
             updated_at = NOW()
         WHERE id = $1`,
        [id, status, httpStatus, abdmTxnId, errorCode, safeMessage, completedAt]
      );
    } catch (err) {
      logger?.warn('Failed to update ABDM transaction outcome', {
        transactionId: id,
        status,
        code: err?.code
      });
    }
  }

  return {
    recordInitiated,
    recordOutcome
  };
}
