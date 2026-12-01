import { useEffect, useState } from 'react';
import * as defaultApi from '../api/client.js';

export default function M4RegistryPanel({ api = defaultApi }) {
  const [dashboard, setDashboard] = useState(null);
  const [hprLookupQuery, setHprLookupQuery] = useState('');
  const [hprLookupResult, setHprLookupResult] = useState(null);
  const [hfrSearchName, setHfrSearchName] = useState('');
  const [hfrSearchResult, setHfrSearchResult] = useState(null);
  const [loginForm, setLoginForm] = useState({ hprId: '', password: '' });
  const [authSessionId, setAuthSessionId] = useState('');
  const [profForm, setProfForm] = useState({
    fullName: '',
    categoryCode: '1',
    systemOfMedicine: 'Modern Medicine',
    councilName: 'MCI',
    registrationNumber: ''
  });
  const [hfrStep, setHfrStep] = useState(1);
  const [hfrTrackingId, setHfrTrackingId] = useState('');
  const [createdFacilityId, setCreatedFacilityId] = useState('');
  const [hfrForm, setHfrForm] = useState({
    facilityName: '',
    ownershipCode: 'P',
    systemOfMedicineCode: '1',
    facilityTypeCode: '1',
    stateLGDCode: '29',
    districtLGDCode: '525',
    addressLine1: '',
    pincode: '',
    specialities: 'Pediatrics',
    sourceOfInformation: 'HRP_SUB_1'
  });
  const [profLinkForm, setProfLinkForm] = useState({ hprIdNumber: '', facilityId: '', roleAtFacility: 'Practitioner' });
  const [bridgeForm, setBridgeForm] = useState({
    facilityId: '',
    facilityName: 'CHIP Clinic',
    hipName: 'CHIPClinicHIP',
    serviceType: 'HIP'
  });
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function refreshAll() {
    const res = await api.getM4Dashboard();
    if (res.ok) {
      setDashboard(res.body);
    }
  }

  useEffect(() => {
    refreshAll();
  }, []);

  async function handleGenerateAadhaarLink() {
    setBusy(true);
    setErrorMessage('');
    setStatusMessage('');
    const res = await api.generateM4AadhaarLink();
    setBusy(false);
    if (!res.ok) {
      setErrorMessage(res.body?.error || 'Failed to generate Aadhaar authentication link.');
      return;
    }
    setStatusMessage(`Aadhaar redirect link generated (valid 5 min): ${res.body.redirectUrl}`);
    await refreshAll();
  }

  async function handlePasswordLogin(e) {
    e.preventDefault();
    setBusy(true);
    setErrorMessage('');
    setStatusMessage('');
    const res = await api.loginM4HprPassword(loginForm);
    setBusy(false);
    if (!res.ok) {
      setErrorMessage(res.body?.error || 'HPR login failed.');
      return;
    }
    setAuthSessionId(res.body.authSessionId || '');
    setStatusMessage(`Authenticated HPR session (${res.body.authSessionId}) — hprToken stored server-side.`);
    await refreshAll();
  }

  async function handleRegisterProfessional(e) {
    e.preventDefault();
    if (!authSessionId) {
      setErrorMessage('Authenticate an HPR session first.');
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
    if (!res.ok) {
      setErrorMessage(res.body?.error || 'HPR professional registration failed.');
      return;
    }
    setStatusMessage(`HPR professional registered: ${res.body.professional?.hpr_id_number || 'submitted'}.`);
    await refreshAll();
  }

  async function handleHfrBasic(e) {
    e.preventDefault();
    if (!authSessionId) {
      setErrorMessage('Authenticate an HPR session (x-hprid-auth) before HFR onboarding.');
      return;
    }
    setBusy(true);
    setErrorMessage('');
    const res = await api.onboardM4FacilityBasic({
      authSessionId,
      facilityInformation: {
        facilityName: hfrForm.facilityName,
        ownershipCode: hfrForm.ownershipCode,
        systemOfMedicineCode: hfrForm.systemOfMedicineCode,
        facilityTypeCode: hfrForm.facilityTypeCode,
        facilityAddressDetails: {
          stateLGDCode: hfrForm.stateLGDCode,
          districtLGDCode: hfrForm.districtLGDCode,
          addressLine1: hfrForm.addressLine1,
          pincode: hfrForm.pincode
        }
      }
    });
    setBusy(false);
    if (!res.ok) {
      setErrorMessage(res.body?.error || 'HFR Step 1 (basic info) failed.');
      return;
    }
    setHfrTrackingId(res.body.trackingId || '');
    setHfrStep(2);
    setStatusMessage(`HFR Step 1 saved (trackingId: ${res.body.trackingId}).`);
    await refreshAll();
  }

  async function handleHfrAdditional() {
    if (!hfrTrackingId) return;
    setBusy(true);
    setErrorMessage('');
    const res = await api.updateM4FacilityAdditional({ trackingId: hfrTrackingId, generalInformation: {} });
    setBusy(false);
    if (!res.ok) {
      setErrorMessage(res.body?.error || 'HFR Step 2 (additional info) failed.');
      return;
    }
    setHfrStep(3);
    setStatusMessage(`HFR Step 2 saved for ${hfrTrackingId}.`);
    await refreshAll();
  }

  async function handleHfrDetailed() {
    if (!hfrTrackingId) return;
    setBusy(true);
    setErrorMessage('');
    const res = await api.updateM4FacilityDetailed({
      trackingId: hfrTrackingId,
      specialities: hfrForm.specialities.split(',').map((s) => s.trim()).filter(Boolean)
    });
    setBusy(false);
    if (!res.ok) {
      setErrorMessage(res.body?.error || 'HFR Step 3 (detailed info) failed.');
      return;
    }
    setHfrStep(4);
    setStatusMessage(`HFR Step 3 saved for ${hfrTrackingId}. Ready to submit.`);
    await refreshAll();
  }

  async function handleHfrSubmit() {
    if (!authSessionId || !hfrTrackingId) return;
    setBusy(true);
    setErrorMessage('');
    const res = await api.submitM4Facility({
      authSessionId,
      trackingId: hfrTrackingId,
      sourceOfInformation: hfrForm.sourceOfInformation
    });
    setBusy(false);
    if (!res.ok) {
      setErrorMessage(res.body?.error || 'HFR Step 4 (submit) failed.');
      return;
    }
    setCreatedFacilityId(res.body.facilityId || '');
    setStatusMessage(`HFR Facility submitted. Facility ID: ${res.body.facilityId || 'pending'}.`);
    await refreshAll();
  }

  async function handleLinkProfToFacility(e) {
    e.preventDefault();
    setBusy(true);
    setErrorMessage('');
    const res = await api.linkM4ProfessionalToFacility(profLinkForm);
    setBusy(false);
    if (!res.ok) {
      setErrorMessage(res.body?.error || 'Local professional-facility link failed.');
      return;
    }
    setStatusMessage(`Linked HPID ${profLinkForm.hprIdNumber} to Facility ${profLinkForm.facilityId} (local CHIP association).`);
    await refreshAll();
  }

  async function handleLookupProfessional(e) {
    e.preventDefault();
    setBusy(true);
    setErrorMessage('');
    const res = await api.lookupM4Professional({ hprId: hprLookupQuery });
    setBusy(false);
    if (!res.ok) {
      setErrorMessage(res.body?.error || 'HPR lookup failed.');
      return;
    }
    setHprLookupResult(res.body);
  }

  async function handleSearchFacilities(e) {
    e.preventDefault();
    setBusy(true);
    setErrorMessage('');
    const res = await api.searchM4Facilities({ facilityName: hfrSearchName });
    setBusy(false);
    if (!res.ok) {
      setErrorMessage(res.body?.error || 'HFR facility search failed.');
      return;
    }
    setHfrSearchResult(res.body);
  }

  async function handleLinkBridge(e) {
    e.preventDefault();
    setBusy(true);
    setErrorMessage('');
    setStatusMessage('');
    const res = await api.linkM4FacilityBridges({
      facilityId: bridgeForm.facilityId,
      facilityName: bridgeForm.facilityName,
      services: [
        {
          hipName: bridgeForm.hipName,
          type: bridgeForm.serviceType,
          active: true
        }
      ]
    });
    setBusy(false);
    if (!res.ok) {
      setErrorMessage(res.body?.error || 'Facility-to-Bridge linkage failed.');
      return;
    }
    setStatusMessage(`Facility ${res.body.facilityId} linked to ${bridgeForm.serviceType} bridge.`);
    await refreshAll();
  }

  const readiness = dashboard?.readiness;

  return (
    <div className="stack">
      <section className="card">
        <div className="card-header">
          <h2>M4 — HPR &amp; HFR Registry Readiness</h2>
          <button type="button" className="secondary" onClick={refreshAll} disabled={busy}>
            Refresh M4 State
          </button>
        </div>
        {readiness && (
          <div className="status-grid">
            <div>
              <strong>NHPR Base URL:</strong> <code>{readiness.nhprBaseUrl}</code>
            </div>
            <div>
              <strong>Bridge ID:</strong> {readiness.bridgeId || 'Not configured'}
            </div>
            <div>
              <strong>Registered Professionals:</strong> {dashboard.professionals?.length || 0}
            </div>
            <div>
              <strong>Registered Facilities:</strong> {dashboard.facilities?.length || 0}
            </div>
          </div>
        )}
        {readiness?.blockers?.map((b) => (
          <p key={b} className="notice error">
            <strong>Blocker:</strong> {b}
          </p>
        ))}
        {readiness?.warnings?.map((w) => (
          <p key={w} className="notice warn">
            <strong>Warning:</strong> {w}
          </p>
        ))}
        {statusMessage && <p className="notice success">{statusMessage}</p>}
        {errorMessage && <p className="notice error">{errorMessage}</p>}
      </section>

      <section className="card">
        <h2>1. HPR Professional Authentication &amp; Lookup</h2>
        <div className="actions" style={{ marginBottom: '1rem' }}>
          <button type="button" onClick={handleGenerateAadhaarLink} disabled={busy}>
            Generate Aadhaar Redirect Link (5-min TTL)
          </button>
        </div>

        <form className="form-grid" onSubmit={handlePasswordLogin}>
          <label>
            Returning HP-ID
            <input
              placeholder="doctor@hpr.abdm"
              value={loginForm.hprId}
              onChange={(e) => setLoginForm({ ...loginForm, hprId: e.target.value })}
              required
            />
          </label>
          <label>
            Password
            <input
              type="password"
              value={loginForm.password}
              onChange={(e) => setLoginForm({ ...loginForm, password: e.target.value })}
              required
            />
          </label>
          <div className="actions">
            <button type="submit" disabled={busy}>
              Login HPR (Password)
            </button>
          </div>
        </form>

        <form className="form-grid" onSubmit={handleLookupProfessional} style={{ marginTop: '1rem' }}>
          <label>
            Lookup 14-digit HPID
            <input
              placeholder="14-digit HPID"
              value={hprLookupQuery}
              onChange={(e) => setHprLookupQuery(e.target.value)}
              required
            />
          </label>
          <div className="actions">
            <button type="submit" className="secondary" disabled={busy}>
              Lookup HPR Professional
            </button>
          </div>
        </form>
        {hprLookupResult && (
          <pre className="json-preview">{JSON.stringify(hprLookupResult, null, 2)}</pre>
        )}

        <form className="form-grid" onSubmit={handleRegisterProfessional} style={{ marginTop: '1rem' }}>
          <label>
            HPR Session ID
            <input value={authSessionId} onChange={(e) => setAuthSessionId(e.target.value)} placeholder="From HPR Login" required />
          </label>
          <label>
            Professional Full Name
            <input value={profForm.fullName} onChange={(e) => setProfForm({ ...profForm, fullName: e.target.value })} required />
          </label>
          <label>
            Category
            <select value={profForm.categoryCode} onChange={(e) => setProfForm({ ...profForm, categoryCode: e.target.value })}>
              <option value="1">Doctor (1)</option>
              <option value="2">Nurse (2)</option>
              <option value="3">Pharmacist (3)</option>
            </select>
          </label>
          <label>
            Council &amp; Reg. No.
            <input
              placeholder="Reg No"
              value={profForm.registrationNumber}
              onChange={(e) => setProfForm({ ...profForm, registrationNumber: e.target.value })}
              required
            />
          </label>
          <div className="actions">
            <button type="submit" disabled={busy}>Register HPR Professional</button>
          </div>
        </form>
      </section>

      <section className="card">
        <h2>2. HFR 4-Step Facility Onboarding &amp; Bridge Linkage</h2>
        <p className="muted">
          Onboarding Step: {hfrStep}/4 {hfrTrackingId ? `| Tracking ID: ${hfrTrackingId}` : ''}{' '}
          {createdFacilityId ? `| Facility ID: ${createdFacilityId}` : ''}
        </p>
        <form className="form-grid" onSubmit={handleHfrBasic}>
          <label>
            Facility Name
            <input value={hfrForm.facilityName} onChange={(e) => setHfrForm({ ...hfrForm, facilityName: e.target.value })} required />
          </label>
          <label>
            Address Line 1
            <input value={hfrForm.addressLine1} onChange={(e) => setHfrForm({ ...hfrForm, addressLine1: e.target.value })} required />
          </label>
          <label>
            Pincode
            <input value={hfrForm.pincode} onChange={(e) => setHfrForm({ ...hfrForm, pincode: e.target.value })} required />
          </label>
          <label>
            Specialities (comma-separated)
            <input value={hfrForm.specialities} onChange={(e) => setHfrForm({ ...hfrForm, specialities: e.target.value })} />
          </label>
          <div className="actions">
            <button type="submit" disabled={busy}>Step 1: Basic Info</button>
            <button type="button" className="secondary" disabled={busy || hfrStep < 2} onClick={handleHfrAdditional}>Step 2: Additional</button>
            <button type="button" className="secondary" disabled={busy || hfrStep < 3} onClick={handleHfrDetailed}>Step 3: Detailed</button>
            <button type="button" disabled={busy || hfrStep < 4} onClick={handleHfrSubmit}>Step 4: Submit Facility</button>
          </div>
        </form>

        <form className="form-grid" onSubmit={handleLinkProfToFacility} style={{ marginTop: '1rem' }}>
          <label>
            14-digit HPID (Local CHIP Association)
            <input value={profLinkForm.hprIdNumber} onChange={(e) => setProfLinkForm({ ...profLinkForm, hprIdNumber: e.target.value })} required />
          </label>
          <label>
            Facility ID (IN...)
            <input value={profLinkForm.facilityId} onChange={(e) => setProfLinkForm({ ...profLinkForm, facilityId: e.target.value })} required />
          </label>
          <div className="actions">
            <button type="submit" className="secondary" disabled={busy}>Associate Locally (CHIP DB)</button>
          </div>
        </form>

        <form className="form-grid" onSubmit={handleSearchFacilities} style={{ marginTop: '1rem' }}>
          <label>
            Search Facility Name
            <input
              placeholder="Child Health Clinic"
              value={hfrSearchName}
              onChange={(e) => setHfrSearchName(e.target.value)}
              required
            />
          </label>
          <div className="actions">
            <button type="submit" className="secondary" disabled={busy}>
              Search HFR Facilities
            </button>
          </div>
        </form>
        {hfrSearchResult && (
          <pre className="json-preview">{JSON.stringify(hfrSearchResult, null, 2)}</pre>
        )}

        <form className="form-grid" onSubmit={handleLinkBridge} style={{ marginTop: '1rem' }}>
          <label>
            Submitted Facility ID (12-char IN...)
            <input
              placeholder="IN0610090166"
              value={bridgeForm.facilityId}
              onChange={(e) => setBridgeForm({ ...bridgeForm, facilityId: e.target.value })}
              required
            />
          </label>
          <label>
            Facility Name
            <input
              value={bridgeForm.facilityName}
              onChange={(e) => setBridgeForm({ ...bridgeForm, facilityName: e.target.value })}
              required
            />
          </label>
          <label>
            Bridge HIP/HIU Name (max 15 chars, alphanumeric)
            <input
              maxLength={15}
              value={bridgeForm.hipName}
              onChange={(e) => setBridgeForm({ ...bridgeForm, hipName: e.target.value })}
              required
            />
          </label>
          <label>
            Role
            <select
              value={bridgeForm.serviceType}
              onChange={(e) => setBridgeForm({ ...bridgeForm, serviceType: e.target.value })}
            >
              <option value="HIP">HIP</option>
              <option value="HIU">HIU</option>
            </select>
          </label>
          <div className="actions">
            <button type="submit" disabled={busy}>
              Link Facility to Bridge
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
