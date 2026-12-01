import crypto from 'node:crypto';

const SESSION_COOKIE_NAME = 'chip_operator_session';
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const MAX_SESSIONS = 500;

export function hashOperatorPassword(password) {
  if (typeof password !== 'string' || password.length < 8) {
    const err = new Error('Password must be at least 8 characters.');
    err.status = 400;
    throw err;
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyOperatorPassword(password, storedHash) {
  if (typeof password !== 'string' || typeof storedHash !== 'string' || !storedHash.startsWith('scrypt:')) {
    return false;
  }
  const [, salt, expectedHex] = storedHash.split(':');
  if (!salt || !expectedHex) return false;
  const actual = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return cookies;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    cookies[key] = decodeURIComponent(val);
  }
  return cookies;
}

export function createRateLimiter({ windowMs = 60_000, maxRequests = 120 } = {}) {
  const hits = new Map();
  return (req, res, next) => {
    const now = Date.now();
    const key = req.ip || req.socket?.remoteAddress || 'unknown';
    let entry = hits.get(key);
    if (!entry || now >= entry.resetAt) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;
    if (hits.size > 2000) {
      for (const [k, v] of hits) {
        if (now >= v.resetAt) hits.delete(k);
      }
    }
    if (entry.count > maxRequests) {
      return res.status(429).json({ error: 'Too many requests. Please slow down.' });
    }
    return next();
  };
}

export function createOperatorAuthService({ config, dbPool = null }) {
  const sessions = new Map();
  if (config.nodeEnv === 'production' && config.operatorAuthEnabled && !config.operatorSessionSecret) {
    throw new Error('CHIP_OPERATOR_SESSION_SECRET must be configured when running in production with operator auth enabled.');
  }
  const signingSecret =
    config.operatorSessionSecret || crypto.randomBytes(32).toString('hex');

  function pruneSessions(now = Date.now()) {
    for (const [id, s] of sessions) {
      if (now >= s.expiresAtMs) sessions.delete(id);
    }
    while (sessions.size >= MAX_SESSIONS) {
      const oldest = sessions.keys().next().value;
      if (!oldest) break;
      sessions.delete(oldest);
    }
  }

  function signSessionId(sessionId) {
    const sig = crypto.createHmac('sha256', signingSecret).update(sessionId).digest('hex');
    return `${sessionId}.${sig}`;
  }

  function verifySignedSessionId(token) {
    if (!token || typeof token !== 'string' || !token.includes('.')) return null;
    const [sessionId, sig] = token.split('.');
    if (!sessionId || !sig) return null;
    const expected = crypto.createHmac('sha256', signingSecret).update(sessionId).digest('hex');
    const a = Buffer.from(sig, 'hex');
    const b = Buffer.from(expected, 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    return sessionId;
  }

  function issueSession(operator) {
    const now = Date.now();
    pruneSessions(now);
    const id = crypto.randomUUID();
    const session = {
      id,
      operatorId: operator.id,
      username: operator.username,
      role: operator.role,
      expiresAtMs: now + SESSION_TTL_MS
    };
    sessions.set(id, session);
    return {
      cookieName: SESSION_COOKIE_NAME,
      cookieValue: signSessionId(id),
      expiresAt: new Date(session.expiresAtMs).toISOString(),
      operator: {
        id: operator.id,
        username: operator.username,
        role: operator.role
      }
    };
  }

  function getSessionFromRequest(req) {
    const cookies = parseCookies(req.headers?.cookie);
    const bearer = (req.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
    const rawToken = cookies[SESSION_COOKIE_NAME] || bearer || null;
    const sessionId = verifySignedSessionId(rawToken);
    if (!sessionId) return null;
    const session = sessions.get(sessionId);
    if (!session) return null;
    if (Date.now() >= session.expiresAtMs) {
      sessions.delete(sessionId);
      return null;
    }
    return session;
  }

  function revokeSessionFromRequest(req) {
    const cookies = parseCookies(req.headers?.cookie);
    const bearer = (req.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
    const rawToken = cookies[SESSION_COOKIE_NAME] || bearer || null;
    const sessionId = verifySignedSessionId(rawToken);
    if (sessionId) {
      sessions.delete(sessionId);
    }
  }

  async function countOperators() {
    if (!dbPool) return 0;
    const res = await dbPool.query(`SELECT COUNT(*)::int AS cnt FROM chip_operators`);
    return res.rows[0]?.cnt || 0;
  }

  async function registerOperator({ username, password, role = 'operator' }) {
    if (!dbPool) {
      const err = new Error('PostgreSQL is not configured.');
      err.status = 503;
      throw err;
    }
    const cleanUser = String(username || '').trim().toLowerCase();
    if (!/^[a-z0-9._-]{3,64}$/.test(cleanUser)) {
      const err = new Error('Username must be 3-64 alphanumeric/._- characters.');
      err.status = 400;
      throw err;
    }
    const allowedRoles = new Set(['admin', 'clinician', 'operator', 'staff']);
    if (!allowedRoles.has(role)) {
      const err = new Error('Invalid role.');
      err.status = 400;
      throw err;
    }
    const passwordHash = hashOperatorPassword(password);
    try {
      const res = await dbPool.query(
        `INSERT INTO chip_operators (username, password_hash, role)
         VALUES ($1, $2, $3)
         RETURNING id, username, role, active, created_at`,
        [cleanUser, passwordHash, role]
      );
      return res.rows[0];
    } catch (err) {
      if (err?.code === '23505') {
        const dup = new Error('Operator username already exists.');
        dup.status = 409;
        throw dup;
      }
      throw err;
    }
  }

  async function authenticateOperator({ username, password }) {
    if (!dbPool) {
      const err = new Error('PostgreSQL is not configured.');
      err.status = 503;
      throw err;
    }
    const cleanUser = String(username || '').trim().toLowerCase();
    const res = await dbPool.query(
      `SELECT id, username, password_hash, role, active FROM chip_operators WHERE username = $1`,
      [cleanUser]
    );
    const op = res.rows[0];
    if (!op || !op.active || !verifyOperatorPassword(password, op.password_hash)) {
      const err = new Error('Invalid username or password.');
      err.status = 401;
      err.code = 'INVALID_CREDENTIALS';
      throw err;
    }
    return issueSession(op);
  }

  function requireOperatorAuth(allowedRoles = null) {
    return (req, res, next) => {
      if (!config.operatorAuthEnabled) {
        return next();
      }
      const session = getSessionFromRequest(req);
      if (!session) {
        return res.status(401).json({
          error: 'Operator authentication required. Sign in at /api/operator/login.',
          code: 'OPERATOR_AUTH_REQUIRED'
        });
      }
      if (Array.isArray(allowedRoles) && allowedRoles.length > 0 && !allowedRoles.includes(session.role)) {
        return res.status(403).json({
          error: 'Forbidden: insufficient operator role.',
          code: 'INSUFFICIENT_ROLE'
        });
      }
      req.operatorSession = session;
      return next();
    };
  }

  return {
    COOKIE_NAME: SESSION_COOKIE_NAME,
    countOperators,
    registerOperator,
    authenticateOperator,
    getSessionFromRequest,
    revokeSessionFromRequest,
    requireOperatorAuth
  };
}
