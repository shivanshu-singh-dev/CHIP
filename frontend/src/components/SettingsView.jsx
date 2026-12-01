import { useEffect, useState } from 'react';
import { Icon } from './ui/Icon.jsx';
import { AlertBanner, PageHeader, StatusBadge } from './ui/Primitives.jsx';

export default function SettingsView({
  api,
  foundationData,
  operatorInfo,
  onRefreshFoundation,
  onLogout
}) {
  const [subTab, setSubTab] = useState('account');
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  const [newUserForm, setNewUserForm] = useState({
    username: '',
    password: '',
    role: 'staff'
  });

  const [m2Dash, setM2Dash] = useState(null);
  const [m3Dash, setM3Dash] = useState(null);
  const [m4Dash, setM4Dash] = useState(null);
  const [retentionResult, setRetentionResult] = useState(null);
  const [bridgeForm, setBridgeForm] = useState({
    facilityId: '',
    facilityName: 'CHIP Clinic',
    hipName: 'CHIPClinicHIP',
    serviceType: 'HIP'
  });

  async function loadExchangeDiagnostics() {
    setBusy(true);
    try {
      const [m2Res, m3Res, m4Res] = await Promise.all([
        api.getM2Dashboard ? api.getM2Dashboard() : Promise.resolve(null),
        api.getM3Dashboard ? api.getM3Dashboard() : Promise.resolve(null),
        api.getM4Dashboard ? api.getM4Dashboard() : Promise.resolve(null)
      ]);
      if (m2Res?.ok) setM2Dash(m2Res.body || null);
      if (m3Res?.ok) setM3Dash(m3Res.body || null);
      if (m4Res?.ok) setM4Dash(m4Res.body || null);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (subTab === 'exchange' || subTab === 'diagnostics') {
      loadExchangeDiagnostics();
    }
  }, [subTab]);

  async function handleCreateOperator(e) {
    e.preventDefault();
    setErrorMessage('');
    setStatusMessage('');
    if (newUserForm.password.length < 8) {
      setErrorMessage('Password must be at least 8 characters.');
      return;
    }
    setBusy(true);
    const res = await api.registerOperator(newUserForm);
    setBusy(false);
    if (!res?.ok) {
      setErrorMessage(res?.body?.error || 'Could not create team operator account.');
      return;
    }
    setStatusMessage(`Created ${newUserForm.role} account for ${newUserForm.username}.`);
    setNewUserForm({ username: '', password: '', role: 'staff' });
  }

  async function handleLinkBridge(e) {
    e.preventDefault();
    setBusy(true);
    setErrorMessage('');
    setStatusMessage('');
    const res = await api.linkM4FacilityBridges({
      facilityId: bridgeForm.facilityId.trim(),
      facilityName: bridgeForm.facilityName.trim(),
      services: [
        {
          hipName: bridgeForm.hipName.trim(),
          type: bridgeForm.serviceType,
          active: true
        }
      ]
    });
    setBusy(false);
    if (!res?.ok) {
      setErrorMessage(res?.body?.error || 'Facility service linkage failed.');
      return;
    }
    setStatusMessage(`Facility ${res.body.facilityId} linked to ${bridgeForm.serviceType} bridge service.`);
    await loadExchangeDiagnostics();
  }

  async function handleRunRetentionCleanup() {
    setBusy(true);
    setErrorMessage('');
    setStatusMessage('');
    const res = await api.runM3RetentionCleanup();
    setBusy(false);
    if (!res?.ok) {
      setErrorMessage(res?.body?.error || 'Retention cleanup failed.');
      return;
    }
    setRetentionResult(res.body);
    setStatusMessage('Data retention cleanup completed.');
  }

  const healthOk = Boolean(foundationData?.health?.ok);
  const dbConnected = Boolean(foundationData?.db?.ok && foundationData?.db?.body?.status === 'connected');
  const capabilities = foundationData?.capabilities?.body || null;
  const bridgeLinks = m4Dash?.bridgeLinks || [];

  return (
    <div className="stack">
      <PageHeader
        title="Settings & Administration"
        description="Manage operator access, clinic exchange configuration, data retention policies, and administrative diagnostics."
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

      <div className="subtabs" role="tablist" aria-label="Settings tabs">
        <button
          type="button"
          className={`subtab ${subTab === 'account' ? 'active' : ''}`}
          onClick={() => setSubTab('account')}
        >
          Account
        </button>
        <button
          type="button"
          className={`subtab ${subTab === 'team' ? 'active' : ''}`}
          onClick={() => setSubTab('team')}
        >
          Team &amp; Operators
        </button>
        <button
          type="button"
          className={`subtab ${subTab === 'exchange' ? 'active' : ''}`}
          onClick={() => setSubTab('exchange')}
        >
          Exchange &amp; Retention
        </button>
        <button
          type="button"
          className={`subtab ${subTab === 'diagnostics' ? 'active' : ''}`}
          onClick={() => setSubTab('diagnostics')}
        >
          Integration Diagnostics
        </button>
      </div>

      {subTab === 'account' ? (
        <section className="card">
          <div className="card-header">
            <div className="card-title-group">
              <h2>Signed-In Operator</h2>
              <p className="card-description">All sensitive ABDM gateway tokens, Aadhaar payloads, and signing keys are isolated on the backend.</p>
            </div>
            {operatorInfo?.authenticated ? (
              <button type="button" className="btn btn-secondary" onClick={onLogout}>
                <Icon name="logout" size={15} />
                <span>Sign Out</span>
              </button>
            ) : null}
          </div>

          <div className="kv-grid">
            <div className="kv-item">
              <span className="kv-label">Username</span>
              <span className="kv-val">{operatorInfo?.operator?.username || 'Unauthenticated'}</span>
            </div>
            <div className="kv-item">
              <span className="kv-label">Role</span>
              <span className="kv-val">{operatorInfo?.operator?.role || '—'}</span>
            </div>
            <div className="kv-item">
              <span className="kv-label">Session Policy</span>
              <span className="kv-val">{operatorInfo?.authEnabled ? 'Authenticated Session (Cookie)' : 'Open Local Mode'}</span>
            </div>
          </div>
        </section>
      ) : null}

      {subTab === 'team' ? (
        <section className="card">
          <div className="card-header">
            <div className="card-title-group">
              <h2>Add Team Operator or Administrator</h2>
              <p className="card-description">Provision an additional clinic staff or admin login for CHIP operations.</p>
            </div>
          </div>
          <form className="form-grid" onSubmit={handleCreateOperator}>
            <label className="field">
              <span className="field-label">Username</span>
              <input
                value={newUserForm.username}
                onChange={(e) => setNewUserForm({ ...newUserForm, username: e.target.value })}
                minLength={3}
                required
              />
            </label>
            <label className="field">
              <span className="field-label">Role</span>
              <select
                value={newUserForm.role}
                onChange={(e) => setNewUserForm({ ...newUserForm, role: e.target.value })}
              >
                <option value="staff">Clinic Staff</option>
                <option value="admin">Administrator</option>
              </select>
            </label>
            <label className="field">
              <span className="field-label">Password</span>
              <input
                type="password"
                value={newUserForm.password}
                onChange={(e) => setNewUserForm({ ...newUserForm, password: e.target.value })}
                minLength={8}
                required
              />
              <span className="field-hint">Minimum 8 characters.</span>
            </label>
            <div className="button-row" style={{ gridColumn: '1 / -1' }}>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                Create Operator Account
              </button>
            </div>
          </form>
        </section>
      ) : null}

      {subTab === 'exchange' ? (
        <div className="stack">
          <section className="card">
            <div className="card-header">
              <div className="card-title-group">
                <h2>Link Facility to ABDM Exchange Bridge</h2>
                <p className="card-description">
                  Bind an approved HFR Facility ID to your clinic&apos;s HIP (provider) or HIU (consumer) bridge service.
                </p>
              </div>
            </div>

            <form className="form-grid" onSubmit={handleLinkBridge}>
              <label className="field">
                <span className="field-label">Submitted Facility ID (IN...)</span>
                <input
                  placeholder="IN0610090166"
                  value={bridgeForm.facilityId}
                  onChange={(e) => setBridgeForm({ ...bridgeForm, facilityId: e.target.value })}
                  required
                />
              </label>
              <label className="field">
                <span className="field-label">Facility Name</span>
                <input
                  value={bridgeForm.facilityName}
                  onChange={(e) => setBridgeForm({ ...bridgeForm, facilityName: e.target.value })}
                  required
                />
              </label>
              <label className="field">
                <span className="field-label">Bridge Service Name (max 15 chars)</span>
                <input
                  maxLength={15}
                  value={bridgeForm.hipName}
                  onChange={(e) => setBridgeForm({ ...bridgeForm, hipName: e.target.value })}
                  required
                />
              </label>
              <label className="field">
                <span className="field-label">Exchange Role</span>
                <select
                  value={bridgeForm.serviceType}
                  onChange={(e) => setBridgeForm({ ...bridgeForm, serviceType: e.target.value })}
                >
                  <option value="HIP">HIP (Health Information Provider)</option>
                  <option value="HIU">HIU (Health Information User)</option>
                </select>
              </label>
              <div className="button-row" style={{ gridColumn: '1 / -1' }}>
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  Link Facility to Bridge
                </button>
              </div>
            </form>

            {bridgeLinks.length > 0 ? (
              <div className="table-wrap" style={{ marginTop: '1rem' }}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Facility ID</th>
                      <th>Bridge ID</th>
                      <th>Service Name</th>
                      <th>Role</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {bridgeLinks.map((b) => (
                      <tr key={b.id}>
                        <td><code>{b.facility_id}</code></td>
                        <td><code>{b.bridge_id}</code></td>
                        <td>{b.hip_name}</td>
                        <td>{b.service_type}</td>
                        <td>
                          <StatusBadge tone={b.active ? 'success' : 'neutral'} label={b.status || 'Active'} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </section>

          <section className="card">
            <div className="card-header">
              <div className="card-title-group">
                <h2>Consent Retention Hygiene</h2>
                <p className="card-description">
                  Remove externally received health records and ephemeral encryption keys whose consent data-erase timestamp has passed.
                </p>
              </div>
              <button type="button" className="btn btn-secondary" onClick={handleRunRetentionCleanup} disabled={busy}>
                Run Retention Cleanup
              </button>
            </div>
            {retentionResult ? (
              <div className="kv-grid">
                <div className="kv-item">
                  <span className="kv-label">Erased Records</span>
                  <span className="kv-val">{retentionResult.erasedRecordsCount ?? 0}</span>
                </div>
                <div className="kv-item">
                  <span className="kv-label">Cleared Ephemeral Keys</span>
                  <span className="kv-val">{retentionResult.erasedKeysCount ?? 0}</span>
                </div>
                <div className="kv-item">
                  <span className="kv-label">Expired Authorisations</span>
                  <span className="kv-val">{retentionResult.expiredArtefactsCount ?? 0}</span>
                </div>
              </div>
            ) : null}
          </section>
        </div>
      ) : null}

      {subTab === 'diagnostics' ? (
        <div className="stack">
          <section className="card">
            <div className="card-header">
              <div className="card-title-group">
                <h2>Administrative Integration Diagnostics</h2>
                <p className="card-description">
                  Internal service health, database status, ABDM HIE-CM v3 environment readiness, and OpenAPI contract documentation.
                </p>
              </div>
              <div className="button-row">
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => { onRefreshFoundation?.(); loadExchangeDiagnostics(); }}>
                  <Icon name="refresh" size={14} />
                  <span>Refresh Diagnostics</span>
                </button>
                <a href="/api-docs" target="_blank" rel="noreferrer" className="btn btn-primary btn-sm">
                  OpenAPI Specification
                </a>
              </div>
            </div>

            <div className="kv-grid">
              <div className="kv-item">
                <span className="kv-label">Backend Service</span>
                <span className="kv-val">
                  <StatusBadge tone={healthOk ? 'success' : 'danger'} label={healthOk ? 'Healthy' : 'Offline'} />
                </span>
              </div>
              <div className="kv-item">
                <span className="kv-label">PostgreSQL</span>
                <span className="kv-val">
                  <StatusBadge
                    tone={dbConnected ? 'success' : 'danger'}
                    label={dbConnected ? `Connected (${foundationData.db.body.database})` : 'Unavailable'}
                  />
                </span>
              </div>
              <div className="kv-item">
                <span className="kv-label">Identity Strategy</span>
                <span className="kv-val">{capabilities?.identityStrategy || '—'}</span>
              </div>
              <div className="kv-item">
                <span className="kv-label">Integrator Classification</span>
                <span className="kv-val">{capabilities?.integratorClassification || '—'}</span>
              </div>
              <div className="kv-item">
                <span className="kv-label">Consent Wording Finalised</span>
                <span className="kv-val">{capabilities ? (capabilities.consentWordingsFinalized ? 'Yes' : 'No') : '—'}</span>
              </div>
              <div className="kv-item">
                <span className="kv-label">Child ABHA Status</span>
                <span className="kv-val">{capabilities ? (capabilities.childAbhaEnabled ? 'Enabled' : 'Disabled') : '—'}</span>
              </div>
              <div className="kv-item">
                <span className="kv-label">Sandbox Credentials</span>
                <span className="kv-val">
                  {capabilities ? (capabilities.sandboxCredentialsConfigured ? 'Configured on backend' : 'Not configured') : '—'}
                </span>
              </div>
            </div>
          </section>

          <div className="grid-2">
            <section className="card">
              <div className="card-header">
                <h3>HIP / HIU Configuration State</h3>
              </div>
              <div className="kv-grid">
                <div className="kv-item">
                  <span className="kv-label">HIP ID</span>
                  <span className="kv-val">{m2Dash?.readiness?.hipId || 'Not configured'}</span>
                </div>
                <div className="kv-item">
                  <span className="kv-label">HIU ID</span>
                  <span className="kv-val">{m3Dash?.readiness?.hiuId || 'Not configured'}</span>
                </div>
                <div className="kv-item">
                  <span className="kv-label">Bridge Callback URL</span>
                  <span className="kv-val" style={{ wordBreak: 'break-all' }}>
                    {m2Dash?.readiness?.bridgeCallbackUrl || 'Not configured'}
                  </span>
                </div>
                <div className="kv-item">
                  <span className="kv-label">HIU Data Push URL</span>
                  <span className="kv-val" style={{ wordBreak: 'break-all' }}>
                    {m3Dash?.readiness?.hiuDataPushUrl || 'Not configured'}
                  </span>
                </div>
              </div>
            </section>

            <section className="card">
              <div className="card-header">
                <h3>HPR / HFR Environment State</h3>
              </div>
              <div className="kv-grid">
                <div className="kv-item">
                  <span className="kv-label">NHPR Base URL</span>
                  <span className="kv-val" style={{ wordBreak: 'break-all' }}>
                    {m4Dash?.readiness?.nhprBaseUrl || '—'}
                  </span>
                </div>
                <div className="kv-item">
                  <span className="kv-label">Bridge ID</span>
                  <span className="kv-val">{m4Dash?.readiness?.bridgeId || 'Not configured'}</span>
                </div>
              </div>
            </section>
          </div>
        </div>
      ) : null}
    </div>
  );
}
