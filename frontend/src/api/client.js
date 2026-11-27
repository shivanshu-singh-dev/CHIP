async function fetchJson(url) {
  const response = await fetch(url, {
    headers: { Accept: 'application/json' }
  });
  const body = await response.json().catch(() => null);
  return {
    ok: response.ok,
    status: response.status,
    body
  };
}

/**
 * Fetches Phase 1 system health, PostgreSQL readiness, and M1 capability flags from CHIP backend.
 */
export async function loadFoundationStatus() {
  const [health, db, capabilities] = await Promise.all([
    fetchJson('/api/health'),
    fetchJson('/api/health/db'),
    fetchJson('/api/m1/capabilities')
  ]);

  return { health, db, capabilities };
}
