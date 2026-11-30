import { useEffect, useState } from 'react';
import * as defaultApi from '../api/client.js';

export default function M4RegistryPanel({ api = defaultApi }) {
  const [dashboard, setDashboard] = useState(null);
  const [hprLookupQuery, setHprLookupQuery] = useState('');
  const [hprLookupResult, setHprLookupResult] = useState(null);
  const [hfrSearchName, setHfrSearchName] = useState('');
  const [hfrSearchResult, setHfrSearchResult] = useState(null);
  const [loginForm, setLoginForm] = useState({ hprId: '', password: '' });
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
    setStatusMessage(`Authenticated HPR session (${res.body.authSessionId}) — hprToken stored server-side.`);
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
      </section>

      <section className="card">
        <h2>2. HFR Facility Lookup &amp; Bridge Linkage</h2>
        <form className="form-grid" onSubmit={handleSearchFacilities}>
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
