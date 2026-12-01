import { useEffect, useState } from 'react';
import { Icon } from './ui/Icon.jsx';
import { AlertBanner, EmptyState, Modal, PageHeader, StatusBadge } from './ui/Primitives.jsx';

const CATEGORY_LABELS = {
  '1': 'Doctor / Medical Practitioner',
  '2': 'Dentist',
  '3': 'Nursing Professional',
  Doctor: 'Doctor / Medical Practitioner',
  Nurse: 'Nursing Professional',
  Pharmacist: 'Pharmacist'
};

function mapRegistrationBadge(status) {
  const s = String(status || '').toLowerCase();
  if (s === 'verified' || s === 'approved' || s === 'active') {
    return { tone: 'success', label: 'Approved' };
  }
  if (s === 'submitted') {
    return { tone: 'success', label: 'Completed' };
  }
  if (s === 'rejected' || s === 'failed') {
    return { tone: 'danger', label: 'Needs attention' };
  }
  return { tone: 'warning', label: 'Awaiting approval' };
}

export default function ProfessionalsView({ api }) {
  const [subTab, setSubTab] = useState('directory');
  const [dashboard, setDashboard] = useState(null);
  const [authSessionId, setAuthSessionId] = useState('');
  const [clinicianVerified, setClinicianVerified] = useState(false);
  const [aadhaarFlow, setAadhaarFlow] = useState(null);
  const [verifiedKyc, setVerifiedKyc] = useState(null);

  const [loginForm, setLoginForm] = useState({ hprId: '', password: '' });
  const [hpidCreateForm, setHpidCreateForm] = useState({
    mobileNumber: '',
    otp: '',
    firstName: '',
    lastName: '',
    email: '',
    password: '',
    hprId: ''
  });
  const [lookupQuery, setLookupQuery] = useState('');
  const [lookupResult, setLookupResult] = useState(null);

  const [profForm, setProfForm] = useState({
    fullName: '',
    categoryCode: '1',
    systemOfMedicine: 'Modern Medicine',
    councilName: 'National Medical Commission',
    registrationNumber: ''
  });

  const [assignForm, setAssignForm] = useState({
    hprIdNumber: '',
    facilityId: '',
    roleAtFacility: 'Paediatrician'
  });

  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function refreshAll() {
    if (!api.getM4Dashboard) return;
    const res = await api.getM4Dashboard();
    if (res?.ok) {
      setDashboard(res.body || null);
      const facs = (res.body?.facilities || []).filter((f) => f.facility_id);
      const profs = (res.body?.professionals || []).filter((p) => p.hpr_id_number);
      if (facs.length > 0 && !assignForm.facilityId) {
        setAssignForm((prev) => ({ ...prev, facilityId: facs[0].facility_id }));
      }
      if (profs.length > 0 && !assignForm.hprIdNumber) {
        setAssignForm((prev) => ({ ...prev, hprIdNumber: profs[0].hpr_id_number }));
      }
    }
  }

  useEffect(() => {
    refreshAll();
  }, []);

  async function handlePasswordLogin(e) {
    e.preventDefault();
    setBusy(true);
    setErrorMessage('');
    setStatusMessage('');
    const res = await api.loginM4HprPassword(loginForm);
    setBusy(false);
    setLoginForm({ hprId: '', password: '' });
    if (!res?.ok) {
      setErrorMessage(res?.body?.error || 'Clinician sign-in failed.');
      return;
    }
    setAuthSessionId(res.body.authSessionId || '');
    setClinicianVerified(true);
    setStatusMessage('Clinician identity session verified cleanly.');
    await refreshAll();
  }

  async function handleGenerateAadhaarLink() {
    setBusy(true);
    setErrorMessage('');
    setStatusMessage('');
    const res = await api.generateM4AadhaarLink();
    setBusy(false);
    if (!res?.ok) {
      setErrorMessage(res?.body?.error || 'Could not generate Aadhaar verification link.');
      return;
    }
    setAadhaarFlow({
      authSessionId: res.body.authSessionId,
      txnId: res.body.txnId,
      redirectUrl: res.body.redirectUrl,
      authenticated: false
    });
    setAuthSessionId(res.body.authSessionId || '');
    setVerifiedKyc(null);
    setStatusMessage('Verification link created (expires in 5 minutes). Open the link to verify Aadhaar, then check status.');
    await refreshAll();
  }

  async function handlePollAadhaar() {
    if (!aadhaarFlow?.txnId) return;
    setBusy(true);
    setErrorMessage('');
    const res = await api.pollM4AadhaarStatus({ txnId: aadhaarFlow.txnId });
    setBusy(false);
    if (!res?.ok) {
      setErrorMessage(res?.body?.error || 'Verification check failed.');
      return;
    }
    setAadhaarFlow((prev) => ({ ...prev, authenticated: Boolean(res.body.authenticated) }));
    setStatusMessage(
      res.body.authenticated
        ? 'Aadhaar identity confirmed. Proceed to verify practitioner account status.'
        : 'Still waiting for Aadhaar authentication to be completed via the redirect link.'
    );
  }

  async function handleVerifyAadhaar() {
    if (!aadhaarFlow?.txnId) return;
    setBusy(true);
    setErrorMessage('');
    const res = await api.verifyM4Aadhaar({ txnId: aadhaarFlow.txnId });
    setBusy(false);
    if (!res?.ok) {
      setErrorMessage(res?.body?.error || 'Could not confirm clinician Aadhaar identity.');
      return;
    }
    setVerifiedKyc(res.body);
    if (res.body.kycProfile?.name && !profForm.fullName) {
      setProfForm((prev) => ({ ...prev, fullName: res.body.kycProfile.name }));
    }
    if (res.body.accountExists) {
      setClinicianVerified(true);
    }
    setStatusMessage(
      res.body.accountExists
        ? 'Existing practitioner registration verified. Clinician session is active.'
        : 'Identity verified. Complete the registration form below to establish a new practitioner profile.'
    );
  }

  async function handleCreateHpid(e) {
    e.preventDefault();
    if (!aadhaarFlow?.txnId) return;
    setBusy(true);
    setErrorMessage('');
    const res = await api.createM4Hpid({
      txnId: aadhaarFlow.txnId,
      mobileNumber: hpidCreateForm.mobileNumber,
      otp: hpidCreateForm.otp || undefined,
      firstName: hpidCreateForm.firstName,
      lastName: hpidCreateForm.lastName,
      email: hpidCreateForm.email,
      password: hpidCreateForm.password,
      hprId: hpidCreateForm.hprId
    });
    setBusy(false);
    setHpidCreateForm({
      mobileNumber: '',
      otp: '',
      firstName: '',
      lastName: '',
      email: '',
      password: '',
      hprId: ''
    });
    if (!res?.ok) {
      setErrorMessage(res?.body?.error || 'Could not create practitioner profile.');
      return;
    }
    setClinicianVerified(true);
    setStatusMessage('Practitioner identity account created cleanly.');
    await refreshAll();
  }

  async function handleLookupProfessional(e) {
    e.preventDefault();
    const trimmed = lookupQuery.trim();
    if (!trimmed) return;
    setBusy(true);
    setErrorMessage('');
    const isMobile = /^\d{10}$/.test(trimmed);
    const res = await api.lookupM4Professional(isMobile ? { mobile: trimmed } : { hprId: trimmed });
    setBusy(false);
    setLookupQuery('');
    if (!res?.ok) {
      setErrorMessage(res?.body?.error || 'Clinician lookup failed.');
      return;
    }
    if (!res.body?.found) {
      setErrorMessage('No registered healthcare professional matched that query.');
      return;
    }
    setLookupResult(res.body.profile || res.body);
  }

  async function handleRegisterProfessional(e) {
    e.preventDefault();
    if (!authSessionId) {
      setErrorMessage('Verify a clinician session in the Verify Clinician Identity tab first.');
      return;
    }
    setBusy(true);
    setErrorMessage('');
    setStatusMessage('');
    const res = await api.registerM4Professional({
      authSessionId,
      practitioner: {
        healthProfessionalType: profForm.categoryCode,
        personalInformation: { fullName: profForm.fullName },
        registrationAcademic: {
          systemOfMedicine: profForm.systemOfMedicine,
          councilName: profForm.councilName,
          registrationNumber: profForm.registrationNumber
        }
      }
    });
    setBusy(false);
    if (!res?.ok) {
      setErrorMessage(res?.body?.error || 'Clinician registration submission failed.');
      return;
    }
    setStatusMessage('Healthcare professional registration submitted cleanly.');
    setSubTab('directory');
    await refreshAll();
  }

  async function handleAssignToFacility(e) {
    e.preventDefault();
    setBusy(true);
    setErrorMessage('');
    setStatusMessage('');
    const res = await api.linkM4ProfessionalToFacility(assignForm);
    setBusy(false);
    if (!res?.ok) {
      setErrorMessage(res?.body?.error || 'Could not assign clinician to clinic roster.');
      return;
    }
    setStatusMessage('Clinician added to the local clinic assignment roster.');
    await refreshAll();
  }

  const professionals = dashboard?.professionals || [];
  const facilities = dashboard?.facilities || [];
  const profFacilityLinks = dashboard?.profFacilityLinks || [];

  return (
    <div className="stack">
      <PageHeader
        title="Healthcare Professionals"
        description="Verify clinician credentials, submit professional registrations, and manage clinic assignments."
        actions={
          <div className="button-row">
            <button type="button" className="btn btn-secondary" onClick={refreshAll} disabled={busy}>
              <Icon name="refresh" size={15} />
              <span>Refresh</span>
            </button>
            <button type="button" className="btn btn-primary" onClick={() => setSubTab('verify')}>
              <Icon name="lock" size={15} />
              <span>Verify Clinician Identity</span>
            </button>
          </div>
        }
      />

      {statusMessage ? (
        <AlertBanner tone="success" onDismiss={() => setStatusMessage('')}>
          {statusMessage}
        </AlertBanner>
      ) : null}
      {errorMessage ? (
        <AlertBanner tone="danger" onDismiss={() => setErrorMessage('')}>
          {errorMessage}
        </AlertBanner>
      ) : null}

      <div className="subtabs" role="tablist" aria-label="Healthcare professionals tabs">
        <button
          type="button"
          className={`subtab ${subTab === 'directory' ? 'active' : ''}`}
          onClick={() => setSubTab('directory')}
        >
          Clinician Directory ({professionals.length})
        </button>
        <button
          type="button"
          className={`subtab ${subTab === 'verify' ? 'active' : ''}`}
          onClick={() => setSubTab('verify')}
        >
          Verify Clinician Identity
        </button>
        <button
          type="button"
          className={`subtab ${subTab === 'register' ? 'active' : ''}`}
          onClick={() => setSubTab('register')}
        >
          Register &amp; Assign Clinic
        </button>
      </div>

      {subTab === 'directory' ? (
        <div className="stack">
          <section className="card">
            <div className="card-header">
              <div className="card-title-group">
                <h2>Search Professional Registration</h2>
                <p className="card-description">Look up a registered practitioner using their 10-digit mobile number or masked professional registration number.</p>
              </div>
            </div>
            <form className="form-grid" onSubmit={handleLookupProfessional} autoComplete="off">
              <label className="field">
                <span className="field-label">Mobile or Registration Number</span>
                <input
                  type="password"
                  autoComplete="off"
                  placeholder="Enter 10-digit mobile or 14-digit registration number"
                  value={lookupQuery}
                  onChange={(e) => setLookupQuery(e.target.value)}
                  required
                />
              </label>
              <div className="button-row" style={{ alignSelf: 'end' }}>
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  Search Directory
                </button>
              </div>
            </form>
          </section>

          <section className="card">
            <div className="card-header">
              <div className="card-title-group">
                <h2>Registered Clinic Practitioners</h2>
                <p className="card-description">Clinicians registered through this platform for paediatric care.</p>
              </div>
            </div>

            {professionals.length === 0 ? (
              <EmptyState
                icon="professionals"
                title="No healthcare professionals registered yet"
                description="Verify a clinician's identity first, then submit their practitioner credentials."
                action={
                  <button type="button" className="btn btn-primary" onClick={() => setSubTab('verify')}>
                    Verify Clinician Identity
                  </button>
                }
              />
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Full Name</th>
                      <th>Category</th>
                      <th>System of Medicine</th>
                      <th>Council</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {professionals.map((p) => {
                      const badge = mapRegistrationBadge(p.registration_status);
                      return (
                        <tr key={p.id}>
                          <td><strong>{p.full_name || '—'}</strong></td>
                          <td>{CATEGORY_LABELS[p.category_code] || p.category_code || '—'}</td>
                          <td>{p.system_of_medicine || '—'}</td>
                          <td>{p.council_code || '—'}</td>
                          <td>
                            <StatusBadge tone={badge.tone} label={badge.label} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {profFacilityLinks.length > 0 ? (
            <section className="card">
              <div className="card-header">
                <div className="card-title-group">
                  <h3>Clinic Staff Roster Assignments ({profFacilityLinks.length})</h3>
                  <p className="card-description">Facility placements recorded within this clinic workspace.</p>
                </div>
              </div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Clinician</th>
                      <th>Facility</th>
                      <th>Clinic Role</th>
                      <th>Assignment Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {profFacilityLinks.map((lnk) => (
                      <tr key={lnk.id}>
                        <td><strong>{lnk.professional_name || '—'}</strong></td>
                        <td>{lnk.facility_name || 'Assigned Facility'}</td>
                        <td>{lnk.role_at_facility}</td>
                        <td>
                          <StatusBadge tone="info" label="Local Clinic Assignment" />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}
        </div>
      ) : null}

      {subTab === 'verify' ? (
        <div className="stack">
          {authSessionId && clinicianVerified ? (
            <AlertBanner tone="success" title="Clinician Session Active">
              Practitioner authorisation is active. You may now submit clinician registrations or clinic facility details.
            </AlertBanner>
          ) : null}

          <div className="grid-2">
            <section className="card">
              <div className="card-header">
                <div className="card-title-group">
                  <h2>Existing Practitioner Sign-In</h2>
                  <p className="card-description">Sign in with an existing practitioner handle and password.</p>
                </div>
              </div>
              <form className="stack" onSubmit={handlePasswordLogin} autoComplete="off">
                <label className="field">
                  <span className="field-label">Professional Handle</span>
                  <input
                    type="password"
                    autoComplete="off"
                    placeholder="Enter professional handle"
                    value={loginForm.hprId}
                    onChange={(e) => setLoginForm({ ...loginForm, hprId: e.target.value })}
                    required
                  />
                </label>
                <label className="field">
                  <span className="field-label">Password</span>
                  <input
                    type="password"
                    autoComplete="current-password"
                    value={loginForm.password}
                    onChange={(e) => setLoginForm({ ...loginForm, password: e.target.value })}
                    required
                  />
                </label>
                <div className="button-row">
                  <button type="submit" className="btn btn-primary" disabled={busy}>
                    {busy ? 'Verifying...' : 'Sign In Clinician'}
                  </button>
                </div>
              </form>
            </section>

            <section className="card">
              <div className="card-header">
                <div className="card-title-group">
                  <h2>Aadhaar Identity Verification</h2>
                  <p className="card-description">Verify clinician Aadhaar identity via redirect link to locate or create a professional registration.</p>
                </div>
              </div>
              <div className="stack">
                <div className="button-row">
                  <button type="button" className="btn btn-primary" onClick={handleGenerateAadhaarLink} disabled={busy}>
                    Generate Verification Link (5 min)
                  </button>
                </div>

                {aadhaarFlow ? (
                  <div className="stack-sm">
                    <div className="kv-item">
                      <span className="kv-label">Verification Portal</span>
                      <a href={aadhaarFlow.redirectUrl} target="_blank" rel="noreferrer" className="kv-val">
                        Open Aadhaar Verification Portal
                      </a>
                    </div>
                    <div className="button-row">
                      <button type="button" className="btn btn-secondary btn-sm" onClick={handlePollAadhaar} disabled={busy}>
                        Check Completion Status
                      </button>
                      <button type="button" className="btn btn-primary btn-sm" onClick={handleVerifyAadhaar} disabled={busy}>
                        Confirm Identity &amp; Check Account
                      </button>
                    </div>
                  </div>
                ) : null}

                {verifiedKyc ? (
                  <div className="kv-grid">
                    <div className="kv-item">
                      <span className="kv-label">Verified Name</span>
                      <span className="kv-val">{verifiedKyc.kycProfile?.name || '—'}</span>
                    </div>
                    <div className="kv-item">
                      <span className="kv-label">Account Status</span>
                      <span className="kv-val">
                        {verifiedKyc.accountExists ? 'Existing Profile Verified' : 'No Existing Registration'}
                      </span>
                    </div>
                  </div>
                ) : null}
              </div>
            </section>
          </div>

          {verifiedKyc && !verifiedKyc.accountExists ? (
            <section className="card">
              <div className="card-header">
                <div className="card-title-group">
                  <h2>Create New Clinician Professional Account</h2>
                  <p className="card-description">Complete profile details to issue a new professional registration after Aadhaar verification.</p>
                </div>
              </div>
              <form className="form-grid" onSubmit={handleCreateHpid} autoComplete="off">
                <label className="field">
                  <span className="field-label">First Name</span>
                  <input
                    value={hpidCreateForm.firstName}
                    onChange={(e) => setHpidCreateForm({ ...hpidCreateForm, firstName: e.target.value })}
                    required
                  />
                </label>
                <label className="field">
                  <span className="field-label">Last Name</span>
                  <input
                    value={hpidCreateForm.lastName}
                    onChange={(e) => setHpidCreateForm({ ...hpidCreateForm, lastName: e.target.value })}
                    required
                  />
                </label>
                <label className="field">
                  <span className="field-label">Mobile Number</span>
                  <input
                    value={hpidCreateForm.mobileNumber}
                    onChange={(e) => setHpidCreateForm({ ...hpidCreateForm, mobileNumber: e.target.value })}
                    required
                  />
                </label>
                <label className="field">
                  <span className="field-label">OTP (if requested)</span>
                  <input
                    type="password"
                    autoComplete="one-time-code"
                    value={hpidCreateForm.otp}
                    onChange={(e) => setHpidCreateForm({ ...hpidCreateForm, otp: e.target.value })}
                  />
                </label>
                <label className="field">
                  <span className="field-label">Email Address</span>
                  <input
                    type="email"
                    value={hpidCreateForm.email}
                    onChange={(e) => setHpidCreateForm({ ...hpidCreateForm, email: e.target.value })}
                    required
                  />
                </label>
                <label className="field">
                  <span className="field-label">Preferred Professional Handle</span>
                  <input
                    type="password"
                    autoComplete="off"
                    placeholder="Enter preferred handle"
                    value={hpidCreateForm.hprId}
                    onChange={(e) => setHpidCreateForm({ ...hpidCreateForm, hprId: e.target.value })}
                    required
                  />
                </label>
                <label className="field">
                  <span className="field-label">Account Password</span>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={hpidCreateForm.password}
                    onChange={(e) => setHpidCreateForm({ ...hpidCreateForm, password: e.target.value })}
                    required
                  />
                </label>
                <div className="button-row" style={{ gridColumn: '1 / -1' }}>
                  <button type="submit" className="btn btn-primary" disabled={busy}>
                    Create Professional Account
                  </button>
                </div>
              </form>
            </section>
          ) : null}
        </div>
      ) : null}

      {subTab === 'register' ? (
        <div className="stack">
          <section className="card">
            <div className="card-header">
              <div className="card-title-group">
                <h2>Register Healthcare Practitioner Credentials</h2>
                <p className="card-description">Submit council registration and clinical discipline under an active clinician session.</p>
              </div>
              <StatusBadge tone={authSessionId ? 'success' : 'warning'} label={authSessionId ? 'Active' : 'Needs attention'} />
            </div>
            <form className="form-grid" onSubmit={handleRegisterProfessional}>
              <label className="field">
                <span className="field-label">Clinician Full Name</span>
                <input
                  placeholder="Dr. Aarav Mehta"
                  value={profForm.fullName}
                  onChange={(e) => setProfForm({ ...profForm, fullName: e.target.value })}
                  required
                />
              </label>
              <label className="field">
                <span className="field-label">Practitioner Category</span>
                <select
                  value={profForm.categoryCode}
                  onChange={(e) => setProfForm({ ...profForm, categoryCode: e.target.value })}
                >
                  <option value="1">Doctor / Medical Practitioner</option>
                  <option value="2">Dentist</option>
                  <option value="3">Nursing Professional</option>
                </select>
              </label>
              <label className="field">
                <span className="field-label">System of Medicine</span>
                <input
                  value={profForm.systemOfMedicine}
                  onChange={(e) => setProfForm({ ...profForm, systemOfMedicine: e.target.value })}
                  required
                />
              </label>
              <label className="field">
                <span className="field-label">Medical Council Name</span>
                <input
                  value={profForm.councilName}
                  onChange={(e) => setProfForm({ ...profForm, councilName: e.target.value })}
                  required
                />
              </label>
              <label className="field">
                <span className="field-label">Council Registration Number</span>
                <input
                  value={profForm.registrationNumber}
                  onChange={(e) => setProfForm({ ...profForm, registrationNumber: e.target.value })}
                  required
                />
              </label>
              <div className="button-row" style={{ gridColumn: '1 / -1' }}>
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  Submit Clinician Registration
                </button>
              </div>
            </form>
          </section>

          <section className="card">
            <div className="card-header">
              <div className="card-title-group">
                <h2>Local Facility Assignment</h2>
                <p className="card-description">
                  Assign a registered clinician to a clinic location within your local roster.
                </p>
              </div>
            </div>
            {professionals.filter((p) => p.hpr_id_number).length === 0 || facilities.filter((f) => f.facility_id).length === 0 ? (
              <EmptyState
                icon="professionals"
                title="Complete clinician and facility registration first"
                description="Once at least one practitioner and one submitted clinic facility exist in the directory, you can assign clinic rosters here."
              />
            ) : (
              <form className="form-grid" onSubmit={handleAssignToFacility}>
                <label className="field">
                  <span className="field-label">Healthcare Professional</span>
                  <select
                    value={assignForm.hprIdNumber}
                    onChange={(e) => setAssignForm({ ...assignForm, hprIdNumber: e.target.value })}
                    required
                  >
                    <option value="">-- Select Clinician --</option>
                    {professionals
                      .filter((p) => p.hpr_id_number)
                      .map((p) => (
                        <option key={p.id} value={p.hpr_id_number}>
                          {p.full_name} ({CATEGORY_LABELS[p.category_code] || p.category_code})
                        </option>
                      ))}
                  </select>
                </label>
                <label className="field">
                  <span className="field-label">Healthcare Facility</span>
                  <select
                    value={assignForm.facilityId}
                    onChange={(e) => setAssignForm({ ...assignForm, facilityId: e.target.value })}
                    required
                  >
                    <option value="">-- Select Facility --</option>
                    {facilities
                      .filter((f) => f.facility_id)
                      .map((f) => (
                        <option key={f.id} value={f.facility_id}>
                          {f.facility_name}
                        </option>
                      ))}
                  </select>
                </label>
                <label className="field">
                  <span className="field-label">Clinic Role</span>
                  <input
                    value={assignForm.roleAtFacility}
                    onChange={(e) => setAssignForm({ ...assignForm, roleAtFacility: e.target.value })}
                    required
                  />
                </label>
                <div className="button-row" style={{ gridColumn: '1 / -1' }}>
                  <button type="submit" className="btn btn-secondary" disabled={busy}>
                    Assign to Clinic Roster
                  </button>
                </div>
              </form>
            )}
          </section>
        </div>
      ) : null}

      <Modal
        open={Boolean(lookupResult)}
        onClose={() => setLookupResult(null)}
        title="Practitioner Profile"
        subtitle="Verified professional registration summary"
      >
        {lookupResult ? (
          <div className="kv-grid">
            <div className="kv-item">
              <span className="kv-label">Full Name</span>
              <span className="kv-val">{lookupResult.name || lookupResult.fullName || '—'}</span>
            </div>
            <div className="kv-item">
              <span className="kv-label">Registration Category</span>
              <span className="kv-val">
                {CATEGORY_LABELS[lookupResult.categoryCode] || lookupResult.category || 'Practitioner'}
              </span>
            </div>
            <div className="kv-item">
              <span className="kv-label">System of Medicine</span>
              <span className="kv-val">{lookupResult.systemOfMedicine || '—'}</span>
            </div>
            <div className="kv-item">
              <span className="kv-label">Status</span>
              <span className="kv-val">
                <StatusBadge tone="success" label={lookupResult.status || 'Active'} />
              </span>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
