import { useEffect, useState } from 'react';
import { Icon } from './ui/Icon.jsx';
import { AlertBanner, EmptyState, Modal, PageHeader, StatusBadge } from './ui/Primitives.jsx';

export default function ProfessionalsView({ api }) {
  const [subTab, setSubTab] = useState('directory');
  const [dashboard, setDashboard] = useState(null);
  const [authSessionId, setAuthSessionId] = useState('');
  const [activeClinician, setActiveClinician] = useState(null);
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
  const [showRawLookup, setShowRawLookup] = useState(false);

  const [profForm, setProfForm] = useState({
    fullName: '',
    categoryCode: '1',
    systemOfMedicine: 'Modern Medicine',
    councilName: 'MCI',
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
      const facs = res.body?.facilities || [];
      const profs = res.body?.professionals || [];
      if (facs.length > 0 && !assignForm.facilityId) {
        const firstSubmitted = facs.find((f) => f.facility_id);
        if (firstSubmitted?.facility_id) {
          setAssignForm((prev) => ({ ...prev, facilityId: firstSubmitted.facility_id }));
        }
      }
      if (profs.length > 0 && !assignForm.hprIdNumber) {
        if (profs[0]?.hpr_id_number) {
          setAssignForm((prev) => ({ ...prev, hprIdNumber: profs[0].hpr_id_number }));
        }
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
    if (!res?.ok) {
      setErrorMessage(res?.body?.error || 'Clinician sign-in failed.');
      return;
    }
    setAuthSessionId(res.body.authSessionId || '');
    setActiveClinician({
      handle: res.body.hprId || loginForm.hprId,
      idNumber: res.body.hprIdNumber || null
    });
    setStatusMessage(`Clinician session verified for ${res.body.hprId || loginForm.hprId}.`);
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
        ? 'Aadhaar identity confirmed. Proceed to check or create the professional account.'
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
    setStatusMessage(
      res.body.accountExists
        ? `Existing Professional ID found (${res.body.hprIdNumber}). Clinician session is active.`
        : 'Identity verified. No existing national Professional ID was found — complete the account form below to create one.'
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
    if (!res?.ok) {
      setErrorMessage(res?.body?.error || 'Could not create clinician Professional ID.');
      return;
    }
    setActiveClinician({ handle: res.body.hprId, idNumber: res.body.hprIdNumber });
    setStatusMessage(`Created Professional ID ${res.body.hprIdNumber || res.body.hprId}.`);
    await refreshAll();
  }

  async function handleLookupProfessional(e) {
    e.preventDefault();
    if (!lookupQuery.trim()) return;
    setBusy(true);
    setErrorMessage('');
    const isMobile = /^\d{10}$/.test(lookupQuery.trim());
    const res = await api.lookupM4Professional(
      isMobile ? { mobile: lookupQuery.trim() } : { hprId: lookupQuery.trim() }
    );
    setBusy(false);
    if (!res?.ok) {
      setErrorMessage(res?.body?.error || 'Clinician lookup did not find a match.');
      return;
    }
    setShowRawLookup(false);
    setLookupResult(res.body);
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
    setStatusMessage(`Clinician registered cleanly (${res.body.professional?.hpr_id_number || 'Submitted'}).`);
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
      setErrorMessage(res?.body?.error || 'Could not assign clinician to facility.');
      return;
    }
    setStatusMessage(
      `Assigned clinician ${assignForm.hprIdNumber} to facility ${assignForm.facilityId} in the local clinic directory.`
    );
    await refreshAll();
  }

  const professionals = dashboard?.professionals || [];
  const facilities = dashboard?.facilities || [];
  const profFacilityLinks = dashboard?.profFacilityLinks || [];

  return (
    <div className="stack">
      <PageHeader
        title="Healthcare Professionals"
        description="Verify clinician credentials, register practitioners in the national healthcare registry, and assign clinic rosters."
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
                <h2>Search Healthcare Professional Directory</h2>
                <p className="card-description">Look up a registered practitioner by 14-digit Professional ID or 10-digit mobile number.</p>
              </div>
            </div>
            <form className="form-grid" onSubmit={handleLookupProfessional}>
              <label className="field">
                <span className="field-label">Professional ID or Mobile Number</span>
                <input
                  placeholder="14-digit ID or 10-digit mobile"
                  value={lookupQuery}
                  onChange={(e) => setLookupQuery(e.target.value)}
                  required
                />
              </label>
              <div className="button-row" style={{ alignSelf: 'end' }}>
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  Search Registry
                </button>
              </div>
            </form>
          </section>

          <section className="card">
            <div className="card-header">
              <div className="card-title-group">
                <h2>Registered Clinic Practitioners</h2>
                <p className="card-description">Clinicians onboarded through CHIP and linked to local paediatric clinics.</p>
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
                      <th>Professional ID</th>
                      <th>Username Handle</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {professionals.map((p) => (
                      <tr key={p.id}>
                        <td>{p.full_name || '—'}</td>
                        <td>
                          <code>{p.hpr_id_number || 'Pending'}</code>
                        </td>
                        <td>{p.hpr_id || '—'}</td>
                        <td>
                          <StatusBadge
                            tone={p.registration_status === 'submitted' || p.registration_status === 'verified' ? 'success' : 'info'}
                            label={p.registration_status || 'Registered'}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {profFacilityLinks.length > 0 ? (
            <section className="card">
              <div className="card-header">
                <div className="card-title-group">
                  <h3>Local Facility Assignments ({profFacilityLinks.length})</h3>
                  <p className="card-description">Clinic-to-clinician associations recorded inside CHIP.</p>
                </div>
              </div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Clinician</th>
                      <th>Professional ID</th>
                      <th>Facility</th>
                      <th>Role</th>
                    </tr>
                  </thead>
                  <tbody>
                    {profFacilityLinks.map((lnk) => (
                      <tr key={lnk.id}>
                        <td>{lnk.professional_name || '—'}</td>
                        <td><code>{lnk.hpr_id_number}</code></td>
                        <td>{lnk.facility_name || lnk.facility_id}</td>
                        <td>{lnk.role_at_facility}</td>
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
          {authSessionId ? (
            <AlertBanner tone="success" title="Clinician Session Verified">
              Active clinician credentials verified{activeClinician?.handle ? ` for ${activeClinician.handle}` : ''}. You may now submit clinician registrations or clinic onboarding steps.
            </AlertBanner>
          ) : null}

          <div className="grid-2">
            <section className="card">
              <div className="card-header">
                <div className="card-title-group">
                  <h2>Existing Practitioner Sign-In</h2>
                  <p className="card-description">Sign in with an existing national Professional Handle and password.</p>
                </div>
              </div>
              <form className="stack" onSubmit={handlePasswordLogin}>
                <label className="field">
                  <span className="field-label">Professional Handle</span>
                  <input
                    placeholder="doctor@hpr.abdm"
                    value={loginForm.hprId}
                    onChange={(e) => setLoginForm({ ...loginForm, hprId: e.target.value })}
                    required
                  />
                </label>
                <label className="field">
                  <span className="field-label">Password</span>
                  <input
                    type="password"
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
                  <p className="card-description">Verify clinician Aadhaar identity via redirect link to locate or create a Professional ID.</p>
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
                      <span className="kv-label">Redirect Verification URL</span>
                      <a href={aadhaarFlow.redirectUrl} target="_blank" rel="noreferrer" className="kv-val" style={{ wordBreak: 'break-all' }}>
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
                        {verifiedKyc.accountExists ? `Active ID: ${verifiedKyc.hprIdNumber}` : 'No Existing Professional ID'}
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
                  <p className="card-description">Complete profile details to issue a new Professional ID after Aadhaar verification.</p>
                </div>
              </div>
              <form className="form-grid" onSubmit={handleCreateHpid}>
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
                    placeholder="clinician@hpr.abdm"
                    value={hpidCreateForm.hprId}
                    onChange={(e) => setHpidCreateForm({ ...hpidCreateForm, hprId: e.target.value })}
                    required
                  />
                </label>
                <label className="field">
                  <span className="field-label">Account Password</span>
                  <input
                    type="password"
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
              <StatusBadge tone={authSessionId ? 'success' : 'warning'} label={authSessionId ? 'Session Active' : 'Verification Required'} />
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
                  Assign a clinician to a facility within CHIP&apos;s internal clinic roster. This manages local clinic staffing only and does not alter external national registries.
                </p>
              </div>
            </div>
            <form className="form-grid" onSubmit={handleAssignToFacility}>
              <label className="field">
                <span className="field-label">14-Digit Professional ID</span>
                <input
                  placeholder="Enter 14-digit ID"
                  value={assignForm.hprIdNumber}
                  onChange={(e) => setAssignForm({ ...assignForm, hprIdNumber: e.target.value })}
                  required
                />
              </label>
              <label className="field">
                <span className="field-label">Facility ID</span>
                <input
                  placeholder="IN..."
                  list="chip-facilities-list"
                  value={assignForm.facilityId}
                  onChange={(e) => setAssignForm({ ...assignForm, facilityId: e.target.value })}
                  required
                />
                <datalist id="chip-facilities-list">
                  {facilities.filter((f) => f.facility_id).map((f) => (
                    <option key={f.id} value={f.facility_id}>
                      {f.facility_name}
                    </option>
                  ))}
                </datalist>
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
                  Assign to Local Clinic Roster
                </button>
              </div>
            </form>
          </section>
        </div>
      ) : null}

      <Modal
        open={Boolean(lookupResult)}
        onClose={() => {
          setLookupResult(null);
          setShowRawLookup(false);
        }}
        title="Clinician Registry Result"
        subtitle="National registry lookup summary"
      >
        {lookupResult ? (
          <div className="stack">
            <div className="kv-grid">
              <div className="kv-item">
                <span className="kv-label">Name</span>
                <span className="kv-val">{lookupResult.name || lookupResult.fullName || '—'}</span>
              </div>
              <div className="kv-item">
                <span className="kv-label">Professional ID</span>
                <span className="kv-val"><code>{lookupResult.hprIdNumber || lookupResult.hprId || '—'}</code></span>
              </div>
              <div className="kv-item">
                <span className="kv-label">Registration Category</span>
                <span className="kv-val">{lookupResult.category || lookupResult.categoryCode || '—'}</span>
              </div>
              <div className="kv-item">
                <span className="kv-label">Status</span>
                <span className="kv-val">{lookupResult.status || 'Found'}</span>
              </div>
            </div>
            <div className="button-row">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setShowRawLookup((p) => !p)}
              >
                {showRawLookup ? 'Hide Technical Response' : 'Technical View'}
              </button>
            </div>
            {showRawLookup ? (
              <pre className="json-preview">{JSON.stringify(lookupResult, null, 2)}</pre>
            ) : null}
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
