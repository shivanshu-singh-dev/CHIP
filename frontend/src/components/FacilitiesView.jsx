import { useEffect, useState } from 'react';
import { Icon } from './ui/Icon.jsx';
import { AlertBanner, EmptyState, PageHeader, StatusBadge } from './ui/Primitives.jsx';

const OWNERSHIP_LABELS = {
  P: 'Private',
  G: 'Government',
  PP: 'Public-Private Partnership'
};

export default function FacilitiesView({ api }) {
  const [subTab, setSubTab] = useState('directory');
  const [dashboard, setDashboard] = useState(null);
  const [searchName, setSearchName] = useState('');
  const [searchResult, setSearchResult] = useState(null);
  const [showRawSearch, setShowRawSearch] = useState(false);

  const [authSessionId, setAuthSessionId] = useState('');
  const [authForm, setAuthForm] = useState({ hprId: '', password: '' });
  const [step, setStep] = useState(1);
  const [trackingId, setTrackingId] = useState('');
  const [createdFacilityId, setCreatedFacilityId] = useState('');

  const [form, setForm] = useState({
    facilityName: '',
    ownershipCode: 'P',
    systemOfMedicineCode: '1',
    facilityTypeCode: '1',
    stateLGDCode: '29',
    districtLGDCode: '525',
    addressLine1: '',
    pincode: '',
    specialities: 'Paediatrics',
    sourceOfInformation: 'HRP_SUB_1'
  });

  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function refreshAll() {
    if (!api.getM4Dashboard) return;
    const res = await api.getM4Dashboard();
    if (res?.ok) {
      setDashboard(res.body || null);
    }
  }

  useEffect(() => {
    refreshAll();
  }, []);

  async function handleClinicianAuth(e) {
    e.preventDefault();
    setBusy(true);
    setErrorMessage('');
    const res = await api.loginM4HprPassword(authForm);
    setBusy(false);
    if (!res?.ok) {
      setErrorMessage(res?.body?.error || 'Could not verify clinician authorisation session.');
      return;
    }
    setAuthSessionId(res.body.authSessionId || '');
    setStatusMessage(`Authorised onboarding session active for ${res.body.hprId || authForm.hprId}.`);
  }

  async function handleSearch(e) {
    e.preventDefault();
    setBusy(true);
    setErrorMessage('');
    const res = await api.searchM4Facilities({ facilityName: searchName.trim() });
    setBusy(false);
    if (!res?.ok) {
      setErrorMessage(res?.body?.error || 'Facility directory search failed.');
      return;
    }
    setShowRawSearch(false);
    setSearchResult(res.body);
  }

  async function handleStep1Basic(e) {
    e.preventDefault();
    if (!authSessionId) {
      setErrorMessage('Verify a facility administrator or clinician session before starting onboarding.');
      return;
    }
    setBusy(true);
    setErrorMessage('');
    setStatusMessage('');
    const res = await api.onboardM4FacilityBasic({
      authSessionId,
      facilityInformation: {
        facilityName: form.facilityName,
        ownershipCode: form.ownershipCode,
        systemOfMedicineCode: form.systemOfMedicineCode,
        facilityTypeCode: form.facilityTypeCode,
        facilityAddressDetails: {
          stateLGDCode: form.stateLGDCode,
          districtLGDCode: form.districtLGDCode,
          addressLine1: form.addressLine1,
          pincode: form.pincode
        }
      }
    });
    setBusy(false);
    if (!res?.ok) {
      setErrorMessage(res?.body?.error || 'Step 1 (Basic Details) could not be saved.');
      return;
    }
    setTrackingId(res.body.trackingId || '');
    setCreatedFacilityId('');
    setStep(2);
    setStatusMessage(`Basic clinic profile saved (Tracking Ref: ${res.body.trackingId}).`);
    await refreshAll();
  }

  async function handleStep2Additional() {
    if (!trackingId) return;
    setBusy(true);
    setErrorMessage('');
    const res = await api.updateM4FacilityAdditional({ trackingId, generalInformation: {} });
    setBusy(false);
    if (!res?.ok) {
      setErrorMessage(res?.body?.error || 'Step 2 (Operating Information) could not be saved.');
      return;
    }
    setStep(3);
    setStatusMessage('Operating schedule and programme details saved.');
    await refreshAll();
  }

  async function handleStep3Detailed() {
    if (!trackingId) return;
    setBusy(true);
    setErrorMessage('');
    const res = await api.updateM4FacilityDetailed({
      trackingId,
      specialities: form.specialities
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    });
    setBusy(false);
    if (!res?.ok) {
      setErrorMessage(res?.body?.error || 'Step 3 (Clinical Specialities) could not be saved.');
      return;
    }
    setStep(4);
    setStatusMessage('Specialities recorded. Ready for final facility submission.');
    await refreshAll();
  }

  async function handleStep4Submit() {
    if (!authSessionId || !trackingId) return;
    setBusy(true);
    setErrorMessage('');
    const res = await api.submitM4Facility({
      authSessionId,
      trackingId,
      sourceOfInformation: form.sourceOfInformation
    });
    setBusy(false);
    if (!res?.ok) {
      setErrorMessage(res?.body?.error || 'Final facility submission failed.');
      return;
    }
    const finalId = res.body.facilityId || '';
    setCreatedFacilityId(finalId);
    setStatusMessage(
      finalId
        ? `Facility registration submitted cleanly. Official Facility ID: ${finalId}.`
        : 'Facility registration submitted and awaiting final ID assignment.'
    );
    await refreshAll();
  }

  function handleResetWizard() {
    setStep(1);
    setTrackingId('');
    setCreatedFacilityId('');
  }

  const facilities = dashboard?.facilities || [];
  const searchList = Array.isArray(searchResult?.facilities)
    ? searchResult.facilities
    : Array.isArray(searchResult?.data)
      ? searchResult.data
      : [];

  return (
    <div className="stack">
      <PageHeader
        title="Healthcare Facilities"
        description="Search the national clinic directory, manage registered clinic profiles, and onboard new paediatric facilities."
        actions={
          <div className="button-row">
            <button type="button" className="btn btn-secondary" onClick={refreshAll} disabled={busy}>
              <Icon name="refresh" size={15} />
              <span>Refresh</span>
            </button>
            <button type="button" className="btn btn-primary" onClick={() => setSubTab('onboard')}>
              <Icon name="plus" size={15} />
              <span>Register Facility</span>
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

      <div className="subtabs" role="tablist" aria-label="Healthcare facility workflows">
        <button
          type="button"
          className={`subtab ${subTab === 'directory' ? 'active' : ''}`}
          onClick={() => setSubTab('directory')}
        >
          Facility Directory ({facilities.length})
        </button>
        <button
          type="button"
          className={`subtab ${subTab === 'search' ? 'active' : ''}`}
          onClick={() => setSubTab('search')}
        >
          Search National Registry
        </button>
        <button
          type="button"
          className={`subtab ${subTab === 'onboard' ? 'active' : ''}`}
          onClick={() => setSubTab('onboard')}
        >
          Register New Facility
        </button>
      </div>

      {subTab === 'directory' ? (
        <section className="card">
          <div className="card-header">
            <div className="card-title-group">
              <h2>Registered Clinics &amp; Healthcare Facilities</h2>
              <p className="card-description">Facilities onboarded or tracked within this clinic platform.</p>
            </div>
          </div>

          {facilities.length === 0 ? (
            <EmptyState
              icon="facilities"
              title="No healthcare facilities onboarded yet"
              description="Use the 4-step registration workflow to onboard a clinic and receive its official Facility ID."
              action={
                <button type="button" className="btn btn-primary" onClick={() => setSubTab('onboard')}>
                  Start Facility Onboarding
                </button>
              }
            />
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Facility Name</th>
                    <th>Facility ID</th>
                    <th>Ownership</th>
                    <th>Location</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {facilities.map((f) => (
                    <tr key={f.id}>
                      <td>{f.facility_name}</td>
                      <td>
                        {f.facility_id ? <code>{f.facility_id}</code> : <span className="muted">Pending Final Submit</span>}
                      </td>
                      <td>{OWNERSHIP_LABELS[f.ownership_code] || f.ownership_code || '—'}</td>
                      <td>
                        {[f.address_line1, f.pincode].filter(Boolean).join(', ') || '—'}
                      </td>
                      <td>
                        <StatusBadge
                          tone={f.facility_id ? 'success' : 'warning'}
                          label={f.facility_id ? f.status || 'Submitted' : f.status || 'In Progress'}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}

      {subTab === 'search' ? (
        <div className="stack">
          <section className="card">
            <div className="card-header">
              <div className="card-title-group">
                <h2>Search Healthcare Facility Registry</h2>
                <p className="card-description">Look up registered clinics or hospitals by facility name.</p>
              </div>
            </div>
            <form className="form-grid" onSubmit={handleSearch}>
              <label className="field">
                <span className="field-label">Facility Name</span>
                <input
                  placeholder="Child Health Clinic"
                  value={searchName}
                  onChange={(e) => setSearchName(e.target.value)}
                  required
                />
              </label>
              <div className="button-row" style={{ alignSelf: 'end' }}>
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  Search Facilities
                </button>
              </div>
            </form>
          </section>

          {searchResult ? (
            <section className="card">
              <div className="card-header">
                <h3>Search Results</h3>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setShowRawSearch((p) => !p)}
                >
                  {showRawSearch ? 'Hide Technical View' : 'Technical View'}
                </button>
              </div>

              {showRawSearch ? (
                <pre className="json-preview">{JSON.stringify(searchResult, null, 2)}</pre>
              ) : searchList.length > 0 ? (
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Facility Name</th>
                        <th>Facility ID</th>
                        <th>District / State</th>
                      </tr>
                    </thead>
                    <tbody>
                      {searchList.map((item, i) => (
                        <tr key={item.facilityId || item.id || i}>
                          <td>{item.facilityName || item.name || '—'}</td>
                          <td><code>{item.facilityId || item.id || '—'}</code></td>
                          <td>{[item.districtName, item.stateName].filter(Boolean).join(', ') || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="stack-sm">
                  <p className="muted">Registry search completed. View technical response for detailed payload fields.</p>
                </div>
              )}
            </section>
          ) : null}
        </div>
      ) : null}

      {subTab === 'onboard' ? (
        <div className="stack">
          {!authSessionId ? (
            <section className="card">
              <div className="card-header">
                <div className="card-title-group">
                  <h2>Clinician Authorisation Required</h2>
                  <p className="card-description">
                    National facility onboarding requires an authorised clinician credential session before submitting Step 1 and Step 4.
                  </p>
                </div>
                <StatusBadge tone="warning" label="Authorisation Needed" />
              </div>
              <form className="form-grid" onSubmit={handleClinicianAuth}>
                <label className="field">
                  <span className="field-label">Professional Handle</span>
                  <input
                    placeholder="doctor@hpr.abdm"
                    value={authForm.hprId}
                    onChange={(e) => setAuthForm({ ...authForm, hprId: e.target.value })}
                    required
                  />
                </label>
                <label className="field">
                  <span className="field-label">Password</span>
                  <input
                    type="password"
                    value={authForm.password}
                    onChange={(e) => setAuthForm({ ...authForm, password: e.target.value })}
                    required
                  />
                </label>
                <div className="button-row" style={{ alignSelf: 'end' }}>
                  <button type="submit" className="btn btn-primary" disabled={busy}>
                    Verify Clinician Session
                  </button>
                </div>
              </form>
            </section>
          ) : (
            <AlertBanner tone="success" title="Authorised Onboarding Session Active">
              Clinician authorisation confirmed. Complete Steps 1 through 4 below to register your clinic.
            </AlertBanner>
          )}

          <section className="card">
            <div className="card-header">
              <div className="card-title-group">
                <h2>4-Step Facility Registration Wizard</h2>
                <p className="card-description">
                  Your official Facility ID is assigned once Step 4 (Final Submission) succeeds.
                </p>
              </div>
              {trackingId ? (
                <button type="button" className="btn btn-secondary btn-sm" onClick={handleResetWizard}>
                  Start Over
                </button>
              ) : null}
            </div>

            <div className="stepper" aria-label="Facility registration progress">
              <span className={`step-chip ${step === 1 ? 'active' : step > 1 ? 'done' : ''}`}>1. Basic Details</span>
              <span className={`step-chip ${step === 2 ? 'active' : step > 2 ? 'done' : ''}`}>2. Operating Profile</span>
              <span className={`step-chip ${step === 3 ? 'active' : step > 3 ? 'done' : ''}`}>3. Specialities</span>
              <span className={`step-chip ${step === 4 ? 'active' : createdFacilityId ? 'done' : ''}`}>4. Final Submit</span>
            </div>

            {createdFacilityId ? (
              <div style={{ marginTop: '1rem' }}>
                <AlertBanner tone="success" title="Facility Registration Complete">
                  Official Facility ID assigned: <strong>{createdFacilityId}</strong>. Network service linking for this facility can be configured in Settings &rarr; Exchange &amp; Retention.
                </AlertBanner>
              </div>
            ) : null}

            <div style={{ marginTop: '1.25rem' }}>
              {step === 1 ? (
                <form className="form-grid" onSubmit={handleStep1Basic}>
                  <label className="field">
                    <span className="field-label">Clinic / Facility Name</span>
                    <input
                      placeholder="Sunrise Child Health Clinic"
                      value={form.facilityName}
                      onChange={(e) => setForm({ ...form, facilityName: e.target.value })}
                      required
                    />
                  </label>

                  <label className="field">
                    <span className="field-label">Ownership Type</span>
                    <select
                      value={form.ownershipCode}
                      onChange={(e) => setForm({ ...form, ownershipCode: e.target.value })}
                    >
                      <option value="P">Private</option>
                      <option value="G">Government</option>
                      <option value="PP">Public-Private Partnership</option>
                    </select>
                  </label>

                  <label className="field">
                    <span className="field-label">Street Address</span>
                    <input
                      placeholder="14 MG Road"
                      value={form.addressLine1}
                      onChange={(e) => setForm({ ...form, addressLine1: e.target.value })}
                      required
                    />
                  </label>

                  <label className="field">
                    <span className="field-label">PIN Code</span>
                    <input
                      placeholder="560001"
                      value={form.pincode}
                      onChange={(e) => setForm({ ...form, pincode: e.target.value })}
                      required
                    />
                  </label>

                  <label className="field">
                    <span className="field-label">State LGD Code</span>
                    <input
                      value={form.stateLGDCode}
                      onChange={(e) => setForm({ ...form, stateLGDCode: e.target.value })}
                    />
                  </label>

                  <label className="field">
                    <span className="field-label">District LGD Code</span>
                    <input
                      value={form.districtLGDCode}
                      onChange={(e) => setForm({ ...form, districtLGDCode: e.target.value })}
                    />
                  </label>

                  <div className="button-row" style={{ gridColumn: '1 / -1' }}>
                    <button type="submit" className="btn btn-primary" disabled={busy || !authSessionId}>
                      Save Basic Details &amp; Continue
                    </button>
                  </div>
                </form>
              ) : null}

              {step === 2 ? (
                <div className="stack">
                  <div className="kv-grid">
                    <div className="kv-item">
                      <span className="kv-label">Tracking Reference</span>
                      <span className="kv-val"><code>{trackingId}</code></span>
                    </div>
                    <div className="kv-item">
                      <span className="kv-label">Facility Name</span>
                      <span className="kv-val">{form.facilityName}</span>
                    </div>
                  </div>
                  <p className="muted">Proceed to attach standard clinic operating metadata and national health programme links.</p>
                  <div className="button-row">
                    <button type="button" className="btn btn-primary" onClick={handleStep2Additional} disabled={busy}>
                      Save Operating Profile &amp; Continue
                    </button>
                  </div>
                </div>
              ) : null}

              {step === 3 ? (
                <div className="stack">
                  <label className="field">
                    <span className="field-label">Clinical Specialities (comma-separated)</span>
                    <input
                      value={form.specialities}
                      onChange={(e) => setForm({ ...form, specialities: e.target.value })}
                    />
                  </label>
                  <div className="button-row">
                    <button type="button" className="btn btn-primary" onClick={handleStep3Detailed} disabled={busy}>
                      Save Specialities &amp; Review
                    </button>
                  </div>
                </div>
              ) : null}

              {step === 4 ? (
                <div className="stack">
                  <div className="kv-grid">
                    <div className="kv-item">
                      <span className="kv-label">Facility Name</span>
                      <span className="kv-val">{form.facilityName}</span>
                    </div>
                    <div className="kv-item">
                      <span className="kv-label">Tracking Reference</span>
                      <span className="kv-val"><code>{trackingId}</code></span>
                    </div>
                    <div className="kv-item">
                      <span className="kv-label">Specialities</span>
                      <span className="kv-val">{form.specialities}</span>
                    </div>
                  </div>
                  <div className="button-row">
                    <button type="button" className="btn btn-primary" onClick={handleStep4Submit} disabled={busy}>
                      {busy ? 'Submitting Facility...' : 'Submit Final Facility Registration'}
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );
}
