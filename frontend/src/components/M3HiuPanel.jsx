import { useEffect, useState } from 'react';
import * as defaultApi from '../api/client.js';

const CORE_HI_TYPES = ['ImmunizationRecord', 'WellnessRecord', 'OPConsultRecord'];

export default function M3HiuPanel({ api = defaultApi }) {
  const [children, setChildren] = useState([]);
  const [dashboard, setDashboard] = useState(null);
  const [selectedRecord, setSelectedRecord] = useState(null);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const now = new Date();
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  const sevenDaysAhead = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

  const [form, setForm] = useState({
    childId: '',
    patientAbhaAddress: '',
    hipId: '',
    purposeCode: 'CAREMGT',
    hiTypes: ['ImmunizationRecord', 'OPConsultRecord'],
    dateFrom: thirtyDaysAgo.toISOString().slice(0, 10),
    dateTo: now.toISOString().slice(0, 10),
    requestExpiry: sevenDaysAhead.toISOString().slice(0, 10)
  });

  async function refreshAll() {
    const [chRes, dashRes] = await Promise.all([api.getM2Children(), api.getM3Dashboard()]);
    if (chRes.ok) {
      const list = chRes.body.children || [];
      setChildren(list);
      if (list.length > 0 && !form.childId) {
        setForm((prev) => ({ ...prev, childId: list[0].id }));
      }
    }
    if (dashRes.ok) {
      setDashboard(dashRes.body);
    }
  }

  useEffect(() => {
    refreshAll();
  }, []);

  function toggleHiType(hiType) {
    setForm((prev) => {
      const exists = prev.hiTypes.includes(hiType);
      const next = exists ? prev.hiTypes.filter((t) => t !== hiType) : [...prev.hiTypes, hiType];
      return { ...prev, hiTypes: next };
    });
  }

  async function handleInitiateConsent(e) {
    e.preventDefault();
    setBusy(true);
    setErrorMessage('');
    setStatusMessage('');

    const res = await api.initiateM3ConsentRequest({
      childId: form.childId || undefined,
      patientAbhaAddress: form.patientAbhaAddress,
      hipId: form.hipId || undefined,
      purposeCode: form.purposeCode,
      hiTypes: form.hiTypes,
      dateFrom: new Date(`${form.dateFrom}T00:00:00.000Z`).toISOString(),
      dateTo: new Date(`${form.dateTo}T23:59:59.999Z`).toISOString(),
      requestExpiry: new Date(`${form.requestExpiry}T23:59:59.999Z`).toISOString()
    });
    setBusy(false);

    if (!res.ok) {
      setErrorMessage(res.body?.error || 'Consent request initiation failed.');
      return;
    }

    setStatusMessage(`Consent request accepted (202), requestId: ${res.body.requestId}. Waiting for ABDM callback.`);
    await refreshAll();
  }

  async function handleFetchArtefact(artefactId) {
    setBusy(true);
    setErrorMessage('');
    setStatusMessage('');
    const res = await api.fetchM3ConsentArtefact(artefactId);
    setBusy(false);
    if (!res.ok) {
      setErrorMessage(res.body?.error || 'Failed to request consent artefact.');
      return;
    }
    setStatusMessage(`Artefact fetch accepted (202) for ${artefactId}.`);
    await refreshAll();
  }

  async function handleRequestHealthInfo(artefactId) {
    setBusy(true);
    setErrorMessage('');
    setStatusMessage('');
    const res = await api.requestM3HealthInfo({ artefactId });
    setBusy(false);
    if (!res.ok) {
      setErrorMessage(res.body?.error || 'Health information request failed.');
      return;
    }
    setStatusMessage(`Health information request accepted (202), requestId: ${res.body.requestId}.`);
    await refreshAll();
  }

  async function handleInspectReceived(id) {
    setErrorMessage('');
    const res = await api.getM3ReceivedRecordById(id);
    if (!res.ok) {
      setErrorMessage(res.body?.error || 'Failed to load received FHIR record.');
      return;
    }
    setSelectedRecord(res.body.record);
  }

  const readiness = dashboard?.readiness;
  const consentRequests = dashboard?.consentRequests || [];
  const artefacts = dashboard?.artefacts || [];
  const dataRequests = dashboard?.dataRequests || [];
  const receivedRecords = dashboard?.receivedRecords || [];

  return (
    <div className="stack">
      <section className="card">
        <div className="card-header">
          <h2>M3 — HIU Readiness &amp; Exchange Summary</h2>
          <button type="button" className="secondary" onClick={refreshAll} disabled={busy}>
            Refresh M3 State
          </button>
        </div>
        {readiness && (
          <div className="status-grid">
            <div>
              <strong>HIU ID:</strong> {readiness.hiuId || 'Not configured'}
            </div>
            <div>
              <strong>Data Push URL:</strong> <code>{readiness.hiuDataPushUrl}</code>
            </div>
            <div>
              <strong>Consent Requests:</strong> {consentRequests.length}
            </div>
            <div>
              <strong>Received Records:</strong> {receivedRecords.length}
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
        <h2>1. Initiate HIU Consent Request</h2>
        <form className="form-grid" onSubmit={handleInitiateConsent}>
          <label>
            Internal Child (Optional)
            <select
              value={form.childId}
              onChange={(e) => setForm({ ...form, childId: e.target.value })}
            >
              <option value="">-- Unlinked / External ABHA --</option>
              {children.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.full_name} ({c.chip_patient_code})
                </option>
              ))}
            </select>
          </label>
          <label>
            Patient ABHA Address
            <input
              placeholder="patient@sbx"
              value={form.patientAbhaAddress}
              onChange={(e) => setForm({ ...form, patientAbhaAddress: e.target.value })}
              required
            />
          </label>
          <label>
            Target HIP ID (Optional)
            <input
              placeholder="All linked HIPs if blank"
              value={form.hipId}
              onChange={(e) => setForm({ ...form, hipId: e.target.value })}
            />
          </label>
          <label>
            Purpose of Use
            <select
              value={form.purposeCode}
              onChange={(e) => setForm({ ...form, purposeCode: e.target.value })}
            >
              <option value="CAREMGT">CAREMGT — Care Management</option>
              <option value="PATRQT">PATRQT — Self-Requested</option>
              <option value="PUBHLTH">PUBHLTH — Public Health</option>
              <option value="BTG">BTG — Break the Glass</option>
              <option value="HPAYMT">HPAYMT — Healthcare Payment</option>
              <option value="DSRCH">DSRCH — Disease Specific Research</option>
            </select>
          </label>
          <label>
            Health Info Date From
            <input
              type="date"
              value={form.dateFrom}
              onChange={(e) => setForm({ ...form, dateFrom: e.target.value })}
              required
            />
          </label>
          <label>
            Health Info Date To
            <input
              type="date"
              value={form.dateTo}
              onChange={(e) => setForm({ ...form, dateTo: e.target.value })}
              required
            />
          </label>
          <label>
            Consent Validity / Expiry Date
            <input
              type="date"
              value={form.requestExpiry}
              onChange={(e) => setForm({ ...form, requestExpiry: e.target.value })}
              required
            />
          </label>
          <div>
            <strong>HI Types (Core Scope)</strong>
            <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', marginTop: '0.35rem' }}>
              {CORE_HI_TYPES.map((t) => (
                <label key={t} style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
                  <input
                    type="checkbox"
                    checked={form.hiTypes.includes(t)}
                    onChange={() => toggleHiType(t)}
                  />
                  {t}
                </label>
              ))}
            </div>
          </div>
          <div className="actions">
            <button type="submit" disabled={busy || form.hiTypes.length === 0}>
              Initiate Consent Request
            </button>
          </div>
        </form>
      </section>

      <section className="card">
        <h2>2. Consent Requests &amp; Artefacts</h2>
        {consentRequests.length === 0 ? (
          <p className="muted">No consent requests initiated yet.</p>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>ABHA Address</th>
                <th>Purpose</th>
                <th>HI Types</th>
                <th>Consent Status</th>
                <th>Tx Status</th>
                <th>ABDM Consent Req ID</th>
              </tr>
            </thead>
            <tbody>
              {consentRequests.map((cr) => (
                <tr key={cr.id}>
                  <td>{cr.patient_abha_address}</td>
                  <td>{cr.purpose_code}</td>
                  <td>{(cr.hi_types || []).join(', ')}</td>
                  <td><strong>{cr.consent_status}</strong></td>
                  <td>{cr.tx_status}</td>
                  <td><code>{cr.consent_request_id || 'pending callback'}</code></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {artefacts.length > 0 && (
          <div style={{ marginTop: '1rem' }}>
            <h3>Consent Artefacts ({artefacts.length})</h3>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Artefact ID</th>
                  <th>Status</th>
                  <th>Approved HI Types</th>
                  <th>Valid Until</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {artefacts.map((a) => (
                  <tr key={a.id}>
                    <td><code>{a.artefact_id}</code></td>
                    <td><strong>{a.status}</strong></td>
                    <td>{(a.hi_types || []).join(', ') || 'Pending fetch'}</td>
                    <td>{a.data_erase_at ? String(a.data_erase_at).slice(0, 10) : '—'}</td>
                    <td style={{ display: 'flex', gap: '0.4rem' }}>
                      <button
                        type="button"
                        className="secondary"
                        disabled={busy}
                        onClick={() => handleFetchArtefact(a.artefact_id)}
                      >
                        Fetch Scope
                      </button>
                      <button
                        type="button"
                        disabled={busy || a.status !== 'GRANTED'}
                        onClick={() => handleRequestHealthInfo(a.artefact_id)}
                      >
                        Request Health Info
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card">
        <h2>3. Health Information Transfers &amp; Received FHIR Records</h2>
        <p className="muted">
          Data Requests: {dataRequests.length} | Received &amp; Decrypted Records: {receivedRecords.length}
        </p>
        {receivedRecords.length > 0 && (
          <table className="data-table">
            <thead>
              <tr>
                <th>Transaction ID</th>
                <th>Care Context</th>
                <th>HI Type</th>
                <th>Supported</th>
                <th>FHIR Valid</th>
                <th>Checksum</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {receivedRecords.map((r) => (
                <tr key={r.id}>
                  <td><code>{r.transaction_id}</code></td>
                  <td><code>{r.care_context_reference}</code></td>
                  <td>{r.hi_type}</td>
                  <td>{r.supported_hi_type ? 'Yes' : 'Unsupported'}</td>
                  <td>{r.fhir_valid ? 'Valid' : 'Invalid'}</td>
                  <td>{r.checksum_verified ? 'Verified' : 'Mismatch'}</td>
                  <td>
                    <button type="button" className="secondary" onClick={() => handleInspectReceived(r.id)}>
                      Inspect Bundle
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {selectedRecord && (
          <div className="inspector">
            <h3>Received FHIR Bundle — {selectedRecord.hi_type}</h3>
            <pre className="json-preview">
              {JSON.stringify(selectedRecord.fhir_bundle, null, 2)}
            </pre>
          </div>
        )}
      </section>
    </div>
  );
}
