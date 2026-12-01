async function requestJson(url, options = {}) {
  try {
    const response = await fetch(url, {
      credentials: 'include',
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
  } catch {
    return {
      ok: false,
      status: 0,
      body: { error: 'Network error: unable to reach CHIP backend.' }
    };
  }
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

export function syncAbhaProfile({ authSessionId = null, enrolmentId = null, guardianId = null }) {
  const params = new URLSearchParams();
  if (authSessionId) params.set('authSessionId', authSessionId);
  if (enrolmentId) params.set('enrolmentId', enrolmentId);
  if (guardianId) params.set('guardianId', guardianId);
  return requestJson(`/api/m1/profile/abha?${params.toString()}`);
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

export function requestAccountRegisterOtp(payload) {
  return requestJson('/api/m1/account/register/request-otp', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export function verifyAccountRegisterOtp(payload) {
  return requestJson('/api/m1/account/register/verify', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export function requestAccountLoginOtp(payload) {
  return requestJson('/api/m1/account/login/request-otp', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export function verifyAccountLoginOtp(payload) {
  return requestJson('/api/m1/account/login/verify', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export function requestAccountRecoverOtp(payload) {
  return requestJson('/api/m1/account/recover/request-otp', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export function verifyAccountRecoverOtp(payload) {
  return requestJson('/api/m1/account/recover/verify', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export function linkParentAbha(payload) {
  return requestJson('/api/m1/account/link-abha', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export function registerChild(payload) {
  return requestJson('/api/m1/children', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export function getChildProfile(childId) {
  return requestJson(`/api/m1/children/${encodeURIComponent(childId)}`);
}

export function associateGuardianToChild(childId, payload) {
  return requestJson(`/api/m1/children/${encodeURIComponent(childId)}/guardians`, {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export function enrolChildAbha(childId, payload) {
  return requestJson(`/api/m1/children/${encodeURIComponent(childId)}/abha/enrol`, {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export function linkVerifiedChildAbha(childId, payload) {
  return requestJson(`/api/m1/children/${encodeURIComponent(childId)}/abha/link-verified`, {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export function syncChildrenFromParentAbha(guardianId, payload) {
  return requestJson(`/api/m1/guardians/${encodeURIComponent(guardianId)}/children/sync-abha`, {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

// --- M2 HIP & Clinical Records ---

export function getM2Dashboard() {
  return requestJson('/api/m2/dashboard');
}

export function getM2Children() {
  return requestJson('/api/m2/children');
}

export function getM2CareContexts() {
  return requestJson('/api/m2/care-contexts');
}

export function getM2Records() {
  return requestJson('/api/m2/records');
}

export function getM2RecordById(id) {
  return requestJson(`/api/m2/records/${encodeURIComponent(id)}`);
}

export function createM2Record(payload) {
  return requestJson('/api/m2/records', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export function generateM2LinkToken(payload) {
  return requestJson('/api/m2/link-token/generate', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export function linkM2CareContexts(payload) {
  return requestJson('/api/m2/link/carecontext', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export function notifyM2ContextChange(payload) {
  return requestJson('/api/m2/link/context/notify', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export function sendM2SmsNotify(payload) {
  return requestJson('/api/m2/link/sms/notify', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

// --- M3 HIU Consent & Health Information Exchange ---

export function getM3Dashboard() {
  return requestJson('/api/m3/dashboard');
}

export function initiateM3ConsentRequest(payload) {
  return requestJson('/api/m3/consent-requests', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export function fetchM3ConsentArtefact(artefactId) {
  return requestJson(`/api/m3/consent-artefacts/${encodeURIComponent(artefactId)}/fetch`, {
    method: 'POST'
  });
}

export function requestM3HealthInfo(payload) {
  return requestJson('/api/m3/health-information/request', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export function getM3ReceivedRecordById(id) {
  return requestJson(`/api/m3/received-records/${encodeURIComponent(id)}`);
}

export function runM3RetentionCleanup() {
  return requestJson('/api/m3/retention/cleanup', { method: 'POST' });
}

export function retryM3Notification(transactionId) {
  return requestJson(`/api/m3/notifications/${encodeURIComponent(transactionId)}/retry`, { method: 'POST' });
}

// --- M4 HPR & HFR Registries ---

export function getM4Dashboard() {
  return requestJson('/api/m4/dashboard');
}

export function generateM4AadhaarLink() {
  return requestJson('/api/m4/hpr/aadhaar/link', { method: 'POST' });
}

export function pollM4AadhaarStatus(payload) {
  return requestJson('/api/m4/hpr/aadhaar/status', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export function verifyM4Aadhaar(payload) {
  return requestJson('/api/m4/hpr/aadhaar/verify', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export function createM4Hpid(payload) {
  return requestJson('/api/m4/hpr/hpid/create', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export function loginM4HprPassword(payload) {
  return requestJson('/api/m4/hpr/auth/password', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export function lookupM4Professional({ hprId, mobile }) {
  const qs = hprId ? `hprId=${encodeURIComponent(hprId)}` : `mobile=${encodeURIComponent(mobile)}`;
  return requestJson(`/api/m4/hpr/lookup?${qs}`);
}

export function searchM4Facilities(payload) {
  return requestJson('/api/m4/hfr/search', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export function linkM4FacilityBridges(payload) {
  return requestJson('/api/m4/hfr/bridge-links', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export function registerM4Professional(payload) {
  return requestJson('/api/m4/hpr/professionals', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export function onboardM4FacilityBasic(payload) {
  return requestJson('/api/m4/hfr/facilities/basic', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export function updateM4FacilityAdditional(payload) {
  return requestJson('/api/m4/hfr/facilities/additional', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export function updateM4FacilityDetailed(payload) {
  return requestJson('/api/m4/hfr/facilities/detailed', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export function submitM4Facility(payload) {
  return requestJson('/api/m4/hfr/facilities/submit', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export function linkM4ProfessionalToFacility(payload) {
  return requestJson('/api/m4/hfr/professional-links', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export function getOperatorMe() {
  return requestJson('/api/operator/me');
}

export function registerOperator(payload) {
  return requestJson('/api/operator/register', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export function loginOperator(payload) {
  return requestJson('/api/operator/login', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export function logoutOperator() {
  return requestJson('/api/operator/logout', { method: 'POST' });
}
