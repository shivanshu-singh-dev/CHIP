async function requestJson(url, options = {}) {
  const response = await fetch(url, {
    headers: {
      Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {})
    },
    ...options
  });
  const body = await response.json().catch(() => null);
  return {
    ok: response.ok,
    status: response.status,
    body
  };
}

export async function loadFoundationStatus() {
  const [health, db, capabilities] = await Promise.all([
    requestJson('/api/health'),
    requestJson('/api/health/db'),
    requestJson('/api/m1/capabilities')
  ]);
  return { health, db, capabilities };
}

export function getEnrolmentConsent() {
  return requestJson('/api/m1/enrol/consent');
}

export function requestEnrolAadhaarOtp(payload) {
  return requestJson('/api/m1/enrol/aadhaar/otp', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export function resendEnrolAadhaarOtp(payload) {
  return requestJson('/api/m1/enrol/aadhaar/resend-otp', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export function verifyEnrolAadhaarOtp(payload) {
  return requestJson('/api/m1/enrol/aadhaar/verify', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export function getAbhaAddressSuggestions(enrolmentId) {
  return requestJson(
    `/api/m1/enrol/abha-address/suggestions?enrolmentId=${encodeURIComponent(enrolmentId)}`
  );
}

export function claimPreferredAbhaAddress(payload) {
  return requestJson('/api/m1/enrol/abha-address', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export function requestLoginOtp(method, identifier) {
  const path = method === 'aadhaar' ? '/api/m1/auth/aadhaar/otp' : '/api/m1/auth/mobile/otp';
  const payload =
    method === 'aadhaar' ? { aadhaarNumber: identifier } : { mobile: identifier };
  return requestJson(path, {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export function verifyLoginOtp(method, authSessionId, otp) {
  const path =
    method === 'aadhaar' ? '/api/m1/auth/aadhaar/verify' : '/api/m1/auth/mobile/verify';
  return requestJson(path, {
    method: 'POST',
    body: JSON.stringify({ authSessionId, otp })
  });
}

export function selectMobileLoginAccount(authSessionId, abhaNumber) {
  return requestJson('/api/m1/auth/mobile/select-user', {
    method: 'POST',
    body: JSON.stringify({ authSessionId, abhaNumber })
  });
}

export function resendLoginOtp(authSessionId) {
  return requestJson('/api/m1/auth/resend-otp', {
    method: 'POST',
    body: JSON.stringify({ authSessionId })
  });
}

export function syncAbhaProfile({ authSessionId = null, enrolmentId = null }) {
  const qs = authSessionId
    ? `authSessionId=${encodeURIComponent(authSessionId)}`
    : `enrolmentId=${encodeURIComponent(enrolmentId)}`;
  return requestJson(`/api/m1/profile/abha?${qs}`);
}

export function getGuardianSummary(guardianId) {
  return requestJson(`/api/m1/guardians/${encodeURIComponent(guardianId)}`);
}

export function registerChildForGuardian(guardianId, payload) {
  return requestJson(`/api/m1/guardians/${encodeURIComponent(guardianId)}/children`, {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}
