import { useEffect, useState } from 'react';
import { Icon } from './ui/Icon.jsx';
import { AlertBanner, EmptyState, Modal, PageHeader, StatusBadge } from './ui/Primitives.jsx';

const OWNERSHIP_LABELS = {
  P: 'Private Clinic',
  G: 'Government Facility',
  PP: 'Public-Private Partnership'
};

function mapFacilityStatus(facility) {
  const s = String(facility?.status || '').toLowerCase();
  if ((s === 'submitted' || s === 'verified') && facility?.facility_id) {
    return { tone: 'success', label: 'Approved' };
  }
  if (s === 'additional_saved' || s === 'detailed_saved') {
    return { tone: 'warning', label: 'Awaiting approval' };
  }
  return { tone: 'neutral', label: 'Draft (Saved Locally)' };
}

export default function FacilitiesView({ api }) {
  const [subTab, setSubTab] = useState('directory');
  const [dashboard, setDashboard] = useState(null);
  const [selectedFacility, setSelectedFacility] = useState(null);
  const [searchName, setSearchName] = useState('');
  const [searchResult, setSearchResult] = useState(null);

  const [authSessionId, setAuthSessionId] = useState('');
  const [authForm, setAuthForm] = useState({ hprId: '', password: '' });
  const [step, setStep] = useState(1);
  const [trackingId, setTrackingId] = useState('');
  const [submissionConfirmed, setSubmissionConfirmed] = useState(false);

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
    setAuthForm({ hprId: '', password: '' });
    if (!res?.ok) {
      setErrorMessage(res?.body?.error || 'Could not verify clinician authorisation session.');
      return;
    }
    setAuthSessionId(res.body.authSessionId || '');
    setStatusMessage('Authorised facility onboarding session active.');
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
    setSearchResult(res.body);
  }

  async function handleStep1Basic(e) {
    e.preventDefault();
    if (!authSessionId) {
      setErrorMessage('Verify a facility administrator or clinician session before starting registration.');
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
    setSubmissionConfirmed(false);
    setStep(2);
    setStatusMessage('Basic clinic details saved cleanly.');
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
    setStatusMessage('Operating profile saved.');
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
    const confirmed = Boolean(res.body.facilityId);
    setSubmissionConfirmed(confirmed);
    setStatusMessage(
      confirmed
        ? 'Facility registration submitted and confirmed.'
        : 'Facility registration submitted and awaiting confirmation.'
    );
    await refreshAll();
  }

  function handleResetWizard() {
    setStep(1);
    setTrackingId('');
    setSubmissionConfirmed(false);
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
        description="Search the healthcare facility directory, manage clinic profiles, and register new paediatric facilities."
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
          Search Facility Directory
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
              <p className="card-description">Facilities managed or onboarded within this clinic workspace.</p>
            </div>
          </div>

          {facilities.length === 0 ? (
            <EmptyState
              icon="facilities"
              title="No healthcare facilities registered yet"
              description="Use the 4-step registration workflow to onboard a clinic profile."
              action={
                <button type="button" className="btn btn-primary" onClick={() => setSubTab('onboard')}>
                  Start Facility Registration
                </button>
              }
            />
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Facility Name</th>
                    <th>Facility Type</th>
                    <th>Address</th>
                    <th>Registration Status</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {facilities.map((f) => {
                    const badge = mapFacilityStatus(f);
                    return (
                      <tr key={f.id}>
                        <td><strong>{f.facility_name}</strong></td>
                        <td>{OWNERSHIP_LABELS[f.ownership_code] || f.ownership_code || 'Clinic'}</td>
                        <td>{[f.address_line1, f.pincode].filter(Boolean).join(', ') || '—'}</td>
                        <td>
                          <StatusBadge tone={badge.tone} label={badge.label} />
                        </td>
                        <td>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => setSelectedFacility(f)}
                          >
                            <Icon name="eye" size={14} />
                            <span>View Profile</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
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
                <h3>Search Results ({searchList.length})</h3>
              </div>

              {searchList.length > 0 ? (
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Facility Name</th>
                        <th>District / State</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {searchList.map((item, i) => (
                        <tr key={item.facilityId || item.id || i}>
                          <td><strong>{item.facilityName || item.name || '—'}</strong></td>
                          <td>{[item.districtName, item.stateName].filter(Boolean).join(', ') || '—'}</td>
                          <td>
                            <StatusBadge tone="success" label="Active" />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="muted">No matching healthcare facilities were found for that query.</p>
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
                    Facility registration requires an authorised clinician credential session before submitting clinic details.
                  </p>
                </div>
                <StatusBadge tone="warning" label="Awaiting approval" />
              </div>
              <form className="form-grid" onSubmit={handleClinicianAuth} autoComplete="off">
                <label className="field">
                  <span className="field-label">Professional Handle</span>
                  <input
                    type="password"
                    autoComplete="off"
                    placeholder="Enter professional handle"
                    value={authForm.hprId}
                    onChange={(e) => setAuthForm({ ...authForm, hprId: e.target.value })}
                    required
                  />
                </label>
                <label className="field">
                  <span className="field-label">Password</span>
                  <input
                    type="password"
                    autoComplete="current-password"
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
                  Save clinic details step by step before submitting final facility registration.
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
              <span className={`step-chip ${step === 4 ? 'active' : submissionConfirmed ? 'done' : ''}`}>4. Final Submit</span>
            </div>

            {submissionConfirmed ? (
              <div style={{ marginTop: '1rem' }}>
                <AlertBanner tone="success" title="Facility Registration Complete">
                  Clinic facility registration has been submitted and confirmed in the healthcare directory.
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
                      <option value="P">Private Clinic</option>
                      <option value="G">Government Facility</option>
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
                    <span className="field-label">State Code</span>
                    <input
                      value={form.stateLGDCode}
                      onChange={(e) => setForm({ ...form, stateLGDCode: e.target.value })}
                    />
                  </label>

                  <label className="field">
                    <span className="field-label">District Code</span>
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
                      <span className="kv-label">Facility Name</span>
                      <span className="kv-val">{form.facilityName}</span>
                    </div>
                    <div className="kv-item">
                      <span className="kv-label">Ownership</span>
                      <span className="kv-val">{OWNERSHIP_LABELS[form.ownershipCode] || form.ownershipCode}</span>
                    </div>
                  </div>
                  <p className="muted">Proceed to attach standard clinic operating hours and care service details.</p>
                  <div className="button-row">
                    <button type="button" className="btn btn-secondary" onClick={() => setStep(1)} disabled={busy}>
                      Back
                    </button>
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
                    <button type="button" className="btn btn-secondary" onClick={() => setStep(2)} disabled={busy}>
                      Back
                    </button>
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
                      <span className="kv-label">Address</span>
                      <span className="kv-val">{[form.addressLine1, form.pincode].filter(Boolean).join(', ')}</span>
                    </div>
                    <div className="kv-item">
                      <span className="kv-label">Specialities</span>
                      <span className="kv-val">{form.specialities}</span>
                    </div>
                  </div>
                  <div className="button-row">
                    <button type="button" className="btn btn-secondary" onClick={() => setStep(3)} disabled={busy}>
                      Back
                    </button>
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

      <Modal
        open={Boolean(selectedFacility)}
        onClose={() => setSelectedFacility(null)}
        title={selectedFacility?.facility_name || 'Facility Profile'}
        subtitle="Healthcare facility overview"
      >
        {selectedFacility ? (
          <div className="kv-grid">
            <div className="kv-item">
              <span className="kv-label">Facility Name</span>
              <span className="kv-val">{selectedFacility.facility_name}</span>
            </div>
            <div className="kv-item">
              <span className="kv-label">Facility Type</span>
              <span className="kv-val">{OWNERSHIP_LABELS[selectedFacility.ownership_code] || selectedFacility.ownership_code || 'Clinic'}</span>
            </div>
            <div className="kv-item">
              <span className="kv-label">Address</span>
              <span className="kv-val">{[selectedFacility.address_line1, selectedFacility.pincode].filter(Boolean).join(', ') || '—'}</span>
            </div>
            <div className="kv-item">
              <span className="kv-label">Registration Status</span>
              <span className="kv-val">
                <StatusBadge
                  tone={mapFacilityStatus(selectedFacility).tone}
                  label={mapFacilityStatus(selectedFacility).label}
                />
              </span>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
