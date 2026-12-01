import { useEffect, useState } from 'react';
import { Icon } from './ui/Icon.jsx';
import { AlertBanner, EmptyState, Modal, PageHeader, StatusBadge } from './ui/Primitives.jsx';

const RECORD_TYPE_OPTIONS = [
  { value: 'ImmunizationRecord', label: 'Immunisation Record' },
  { value: 'WellnessRecord', label: 'Child Wellness Check' },
  { value: 'OPConsultRecord', label: 'Outpatient Consultation' }
];

const RECORD_TYPE_LABELS = {
  ImmunizationRecord: 'Immunisation Record',
  WellnessRecord: 'Child Wellness Check',
  OPConsultRecord: 'Outpatient Consultation',
  DischargeSummary: 'Discharge Summary',
  DiagnosticReport: 'Diagnostic Report',
  HealthDocumentRecord: 'Clinical Document',
  Prescription: 'Prescription'
};

const PURPOSE_LABELS = {
  CAREMGT: 'Care Management',
  BTG: 'Emergency Access'
};

function mapConsentBadge(status) {
  const s = String(status || '').toUpperCase();
  if (s === 'GRANTED') return { tone: 'success', label: 'Approved' };
  if (s === 'DENIED') return { tone: 'danger', label: 'Declined' };
  if (s === 'REVOKED') return { tone: 'danger', label: 'Declined' };
  if (s === 'EXPIRED') return { tone: 'neutral', label: 'Expired' };
  if (s === 'PAUSED') return { tone: 'warning', label: 'Inactive' };
  return { tone: 'warning', label: 'Awaiting approval' };
}

function mapTransferBadge(txStatus) {
  const s = String(txStatus || '').toLowerCase();
  if (s === 'notified' || s === 'validated' || s === 'decrypted' || s === 'data_received') {
    return { tone: 'success', label: 'Completed' };
  }
  if (s === 'failed' || s === 'error') return { tone: 'danger', label: 'Unable to complete' };
  if (s === 'acknowledged' || s === 'accepted_waiting' || s === 'sent') {
    return { tone: 'warning', label: 'Awaiting approval' };
  }
  return { tone: 'neutral', label: 'Needs attention' };
}

function formatClinicalCategory(resourceType) {
  switch (resourceType) {
    case 'Composition':
      return 'Clinical Summary';
    case 'Patient':
      return 'Patient Demographics';
    case 'Practitioner':
      return 'Attending Clinician';
    case 'Organization':
      return 'Healthcare Facility';
    case 'Immunization':
      return 'Immunisation';
    case 'ImmunizationRecommendation':
      return 'Next Dose Due';
    case 'Observation':
      return 'Clinical Observation';
    case 'Condition':
      return 'Presenting Condition';
    case 'AllergyIntolerance':
      return 'Allergy';
    case 'MedicationRequest':
      return 'Medication Order';
    case 'Appointment':
      return 'Follow-Up Appointment';
    case 'Encounter':
      return 'Clinic Visit';
    default:
      return 'Clinical Entry';
  }
}

function extractEntrySummaries(fhirBundle) {
  const entries = fhirBundle?.entry || [];
  return entries
    .map((item) => item?.resource)
    .filter((res) => res && res.resourceType !== 'Patient' && res.resourceType !== 'Organization')
    .map((res, idx) => ({
      key: `${res.resourceType || 'entry'}-${idx}`,
      category: formatClinicalCategory(res.resourceType),
      summary:
        res.title ||
        res.vaccineCode?.text ||
        res.code?.text ||
        res.medicationCodeableConcept?.text ||
        res.name?.[0]?.text ||
        (res.valueQuantity ? `${res.valueQuantity.value} ${res.valueQuantity.unit || ''}`.trim() : null) ||
        'Documented in record'
    }));
}

export default function ConsentExchangeView({ api }) {
  const [subTab, setSubTab] = useState('requests');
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
    purposeCode: 'CAREMGT',
    hiTypes: ['ImmunizationRecord', 'OPConsultRecord'],
    dateFrom: thirtyDaysAgo.toISOString().slice(0, 10),
    dateTo: now.toISOString().slice(0, 10),
    requestExpiry: sevenDaysAhead.toISOString().slice(0, 10)
  });

  async function refreshAll() {
    const [chRes, dashRes] = await Promise.all([
      api.getM2Children ? api.getM2Children() : Promise.resolve(null),
      api.getM3Dashboard ? api.getM3Dashboard() : Promise.resolve(null)
    ]);

    if (chRes?.ok) {
      const list = chRes.body?.children || [];
      setChildren(list);
      if (list.length > 0 && !form.childId) {
        setForm((prev) => ({ ...prev, childId: list[0].id }));
      }
    }
    if (dashRes?.ok) {
      setDashboard(dashRes.body || null);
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
      patientAbhaAddress: form.patientAbhaAddress.trim(),
      purposeCode: form.purposeCode,
      hiTypes: form.hiTypes,
      dateFrom: new Date(`${form.dateFrom}T00:00:00.000Z`).toISOString(),
      dateTo: new Date(`${form.dateTo}T23:59:59.999Z`).toISOString(),
      requestExpiry: new Date(`${form.requestExpiry}T23:59:59.999Z`).toISOString()
    });
    setBusy(false);
    setForm((prev) => ({ ...prev, patientAbhaAddress: '' }));

    if (!res?.ok) {
      setErrorMessage(res?.body?.error || 'Could not submit record access request.');
      return;
    }

    setStatusMessage(
      'Access request submitted cleanly. Awaiting approval from the patient or guardian in their personal health app.'
    );
    setSubTab('requests');
    await refreshAll();
  }

  async function handleFetchArtefact(artefactId) {
    setBusy(true);
    setErrorMessage('');
    setStatusMessage('');
    const res = await api.fetchM3ConsentArtefact(artefactId);
    setBusy(false);
    if (!res?.ok) {
      setErrorMessage(res?.body?.error || 'Failed to refresh consent permission details.');
      return;
    }
    setStatusMessage('Permission refresh requested. Authorised record scope will update shortly.');
    await refreshAll();
  }

  async function handleRequestHealthInfo(artefactId) {
    setBusy(true);
    setErrorMessage('');
    setStatusMessage('');
    const res = await api.requestM3HealthInfo({ artefactId });
    setBusy(false);
    if (!res?.ok) {
      setErrorMessage(res?.body?.error || 'Failed to initiate health record transfer.');
      return;
    }
    setStatusMessage('Record transfer requested and currently in progress.');
    await refreshAll();
  }

  async function handleInspectReceived(id) {
    setErrorMessage('');
    const res = await api.getM3ReceivedRecordById(id);
    if (!res?.ok) {
      setErrorMessage(res?.body?.error || 'Failed to open received clinical record.');
      return;
    }
    setSelectedRecord(res.body.record);
  }

  async function handleRetryNotification(transactionId) {
    setBusy(true);
    setErrorMessage('');
    setStatusMessage('');
    const res = await api.retryM3Notification(transactionId);
    setBusy(false);
    if (!res?.ok) {
      setErrorMessage(res?.body?.error || 'Could not retry receipt confirmation.');
      return;
    }
    setStatusMessage('Delivery confirmation queued cleanly.');
    await refreshAll();
  }

  const consentRequests = dashboard?.consentRequests || [];
  const artefacts = dashboard?.artefacts || [];
  const dataRequests = dashboard?.dataRequests || [];
  const receivedRecords = dashboard?.receivedRecords || [];

  return (
    <div className="stack">
      <PageHeader
        title="Consent & Access"
        description="Request external clinical records with explicit guardian or patient consent and inspect transferred care histories."
        actions={
          <div className="button-row">
            <button type="button" className="btn btn-secondary" onClick={refreshAll} disabled={busy}>
              <Icon name="refresh" size={15} />
              <span>Refresh</span>
            </button>
            <button type="button" className="btn btn-primary" onClick={() => setSubTab('new')}>
              <Icon name="plus" size={15} />
              <span>New Access Request</span>
            </button>
          </div>
        }
      />

      <AlertBanner tone="info" title="Patient-Controlled Consent">
        Access approvals are completed directly by the patient or guardian through their personal health app. Clinic staff only view records within the approved scope and validity period.
      </AlertBanner>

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

      <div className="subtabs" role="tablist" aria-label="Consent and access tabs">
        <button
          type="button"
          className={`subtab ${subTab === 'requests' ? 'active' : ''}`}
          onClick={() => setSubTab('requests')}
        >
          Access Requests ({consentRequests.length})
        </button>
        <button
          type="button"
          className={`subtab ${subTab === 'artefacts' ? 'active' : ''}`}
          onClick={() => setSubTab('artefacts')}
        >
          Consent Authorisations ({artefacts.length})
        </button>
        <button
          type="button"
          className={`subtab ${subTab === 'received' ? 'active' : ''}`}
          onClick={() => setSubTab('received')}
        >
          Received Records ({receivedRecords.length})
        </button>
        <button
          type="button"
          className={`subtab ${subTab === 'new' ? 'active' : ''}`}
          onClick={() => setSubTab('new')}
        >
          New Access Request
        </button>
      </div>

      {subTab === 'requests' ? (
        <section className="card">
          <div className="card-header">
            <div className="card-title-group">
              <h2>Submitted Consent Requests</h2>
              <p className="card-description">Track whether each patient or guardian has approved, declined, or expired permission.</p>
            </div>
          </div>
          {consentRequests.length === 0 ? (
            <EmptyState
              icon="consent"
              title="No access requests submitted yet"
              description="Submit a consent request when clinicians need prior immunisations or consultations from external facilities."
              action={
                <button type="button" className="btn btn-primary" onClick={() => setSubTab('new')}>
                  Create Access Request
                </button>
              }
            />
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Patient</th>
                    <th>Purpose</th>
                    <th>Requested Record Types</th>
                    <th>Requested Date Range</th>
                    <th>Request Date</th>
                    <th>Validity</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {consentRequests.map((cr) => {
                    const cBadge = mapConsentBadge(cr.consent_status);
                    return (
                      <tr key={cr.id}>
                        <td><strong>{cr.child_name || 'External Patient'}</strong></td>
                        <td>{PURPOSE_LABELS[cr.purpose_code] || cr.purpose_code}</td>
                        <td>{(cr.hi_types || []).map((t) => RECORD_TYPE_LABELS[t] || t).join(', ')}</td>
                        <td>
                          {cr.date_from ? String(cr.date_from).slice(0, 10) : '—'} to{' '}
                          {cr.date_to ? String(cr.date_to).slice(0, 10) : '—'}
                        </td>
                        <td>{cr.created_at ? String(cr.created_at).slice(0, 10) : '—'}</td>
                        <td>
                          {cr.consent_expiry || cr.request_expiry
                            ? String(cr.consent_expiry || cr.request_expiry).slice(0, 10)
                            : '—'}
                        </td>
                        <td>
                          <StatusBadge tone={cBadge.tone} label={cBadge.label} />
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

      {subTab === 'artefacts' ? (
        <section className="card">
          <div className="card-header">
            <div className="card-title-group">
              <h2>Patient Consent Authorisations</h2>
              <p className="card-description">
                When a patient approves access, verify the permitted record scope and initiate a clinical data transfer.
              </p>
            </div>
          </div>

          {artefacts.length === 0 ? (
            <EmptyState
              icon="consent"
              title="No consent authorisations received yet"
              description="Approved authorisations appear here once confirmed in the patient or guardian personal health app."
            />
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Patient</th>
                    <th>Permitted Record Types</th>
                    <th>Access Expires</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {artefacts.map((a) => {
                    const badge = mapConsentBadge(a.status);
                    return (
                      <tr key={a.id}>
                        <td><strong>{a.child_name || 'Authorised Patient'}</strong></td>
                        <td>
                          {a.hi_types?.length
                            ? a.hi_types.map((t) => RECORD_TYPE_LABELS[t] || t).join(', ')
                            : 'Refresh scope to view'}
                        </td>
                        <td>{a.data_erase_at ? String(a.data_erase_at).slice(0, 10) : '—'}</td>
                        <td>
                          <StatusBadge tone={badge.tone} label={badge.label} />
                        </td>
                        <td>
                          <div className="button-row">
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              disabled={busy}
                              onClick={() => handleFetchArtefact(a.artefact_id)}
                            >
                              Refresh Scope
                            </button>
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              disabled={busy || a.status !== 'GRANTED'}
                              onClick={() => handleRequestHealthInfo(a.artefact_id)}
                            >
                              Request Records
                            </button>
                          </div>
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

      {subTab === 'received' ? (
        <div className="stack">
          <section className="card">
            <div className="card-header">
              <div className="card-title-group">
                <h2>Received Clinical Records</h2>
                <p className="card-description">
                  Transferred clinical records are retained only during the active consent validity window.
                </p>
              </div>
            </div>

            {receivedRecords.length === 0 ? (
              <EmptyState
                icon="records"
                title="No external records transferred yet"
                description="Once an approved consent authorisation is fulfilled, patient records will appear here for clinician review."
              />
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Patient</th>
                      <th>Record Type</th>
                      <th>Received</th>
                      <th>Status</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {receivedRecords.map((rec) => {
                      const available = !rec.erased_at && rec.fhir_valid && rec.checksum_verified;
                      const badge = rec.erased_at
                        ? { tone: 'neutral', label: 'Expired' }
                        : available
                          ? { tone: 'success', label: 'Available' }
                          : { tone: 'danger', label: 'Needs attention' };
                      return (
                        <tr key={rec.id}>
                          <td><strong>{rec.child_name || 'External Patient'}</strong></td>
                          <td>{RECORD_TYPE_LABELS[rec.hi_type] || rec.hi_type || 'Clinical Record'}</td>
                          <td>{rec.received_at ? String(rec.received_at).slice(0, 10) : '—'}</td>
                          <td>
                            <StatusBadge tone={badge.tone} label={badge.label} />
                          </td>
                          <td>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => handleInspectReceived(rec.id)}
                            >
                              <Icon name="eye" size={14} />
                              <span>View Record</span>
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

          {dataRequests.length > 0 ? (
            <section className="card">
              <div className="card-header">
                <h3>Transfer Activity ({dataRequests.length})</h3>
              </div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Patient</th>
                      <th>Requested On</th>
                      <th>Transfer Status</th>
                      <th>Receipt Confirmation</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dataRequests.slice(0, 8).map((dr) => {
                      const tBadge = mapTransferBadge(dr.tx_status);
                      return (
                        <tr key={dr.id}>
                          <td>{dr.child_name || 'External Patient Transfer'}</td>
                          <td>{dr.created_at ? String(dr.created_at).slice(0, 10) : '—'}</td>
                          <td>
                            <StatusBadge tone={tBadge.tone} label={tBadge.label} />
                          </td>
                          <td>
                            <StatusBadge
                              tone={dr.notify_status === 'sent' ? 'success' : dr.notify_status === 'failed' ? 'danger' : 'warning'}
                              label={
                                dr.notify_status === 'sent'
                                  ? 'Completed'
                                  : dr.notify_status === 'failed'
                                    ? 'Needs attention'
                                    : 'Awaiting approval'
                              }
                            />
                          </td>
                          <td>
                            {dr.notify_status === 'failed' ? (
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                disabled={busy}
                                onClick={() => handleRetryNotification(dr.transaction_id)}
                              >
                                Retry Notification
                              </button>
                            ) : (
                              <span className="muted">&mdash;</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}
        </div>
      ) : null}

      {subTab === 'new' ? (
        <section className="card">
          <div className="card-header">
            <div className="card-title-group">
              <h2>Initiate Patient Record Access Request</h2>
              <p className="card-description">
                Enter the patient&apos;s health address, clinical purpose, record categories, and date range needed for care.
              </p>
            </div>
          </div>

          <form className="form-grid" onSubmit={handleInitiateConsent} autoComplete="off">
            <label className="field">
              <span className="field-label">Clinic Patient Chart (Optional)</span>
              <select value={form.childId} onChange={(e) => setForm({ ...form, childId: e.target.value })}>
                <option value="">-- External Patient --</option>
                {children.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.full_name}
                  </option>
                ))}
              </select>
            </label>

            <label className="field">
              <span className="field-label">
                Patient ABHA Address <span className="field-required">*</span>
              </span>
              <input
                type="password"
                autoComplete="off"
                placeholder="Enter patient ABHA address"
                value={form.patientAbhaAddress}
                onChange={(e) => setForm({ ...form, patientAbhaAddress: e.target.value })}
                required
              />
              <span className="field-hint">Masked on entry and never revealed in records or alerts.</span>
            </label>

            <label className="field">
              <span className="field-label">Access Purpose</span>
              <select
                value={form.purposeCode}
                onChange={(e) => setForm({ ...form, purposeCode: e.target.value })}
              >
                <option value="CAREMGT">Care Management</option>
                <option value="BTG">Emergency Break-the-Glass</option>
              </select>
            </label>

            <label className="field">
              <span className="field-label">Records From</span>
              <input
                type="date"
                value={form.dateFrom}
                onChange={(e) => setForm({ ...form, dateFrom: e.target.value })}
                required
              />
            </label>

            <label className="field">
              <span className="field-label">Records To</span>
              <input
                type="date"
                value={form.dateTo}
                onChange={(e) => setForm({ ...form, dateTo: e.target.value })}
                required
              />
            </label>

            <label className="field">
              <span className="field-label">Consent Validity Expiry</span>
              <input
                type="date"
                value={form.requestExpiry}
                onChange={(e) => setForm({ ...form, requestExpiry: e.target.value })}
                required
              />
            </label>

            <div className="field" style={{ gridColumn: '1 / -1' }}>
              <span className="field-label">Requested Clinical Categories</span>
              <div className="checkbox-inline-group">
                {RECORD_TYPE_OPTIONS.map((opt) => (
                  <label key={opt.value} className="check-pill">
                    <input
                      type="checkbox"
                      checked={form.hiTypes.includes(opt.value)}
                      onChange={() => toggleHiType(opt.value)}
                    />
                    <span>{opt.label}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="button-row" style={{ gridColumn: '1 / -1' }}>
              <button type="submit" className="btn btn-primary" disabled={busy || form.hiTypes.length === 0}>
                {busy ? 'Submitting Request...' : 'Submit Access Request'}
              </button>
            </div>
          </form>
        </section>
      ) : null}

      <Modal
        open={Boolean(selectedRecord)}
        onClose={() => setSelectedRecord(null)}
        title="Received Clinical Record"
        subtitle={
          selectedRecord
            ? `${selectedRecord.child_name || 'External Patient'} · ${RECORD_TYPE_LABELS[selectedRecord.hi_type] || selectedRecord.hi_type || 'Clinical Record'}`
            : ''
        }
      >
        {selectedRecord ? (
          <div className="stack">
            <div className="kv-grid">
              <div className="kv-item">
                <span className="kv-label">Availability Status</span>
                <span className="kv-val">
                  <StatusBadge
                    tone={selectedRecord.erased_at ? 'neutral' : selectedRecord.fhir_valid && selectedRecord.checksum_verified ? 'success' : 'danger'}
                    label={
                      selectedRecord.erased_at
                        ? 'Expired'
                        : selectedRecord.fhir_valid && selectedRecord.checksum_verified
                          ? 'Available'
                          : 'Needs attention'
                    }
                  />
                </span>
              </div>
              <div className="kv-item">
                <span className="kv-label">Received On</span>
                <span className="kv-val">
                  {selectedRecord.received_at ? String(selectedRecord.received_at).slice(0, 10) : '—'}
                </span>
              </div>
              <div className="kv-item">
                <span className="kv-label">Retention Status</span>
                <span className="kv-val">
                  {selectedRecord.erased_at
                    ? `Erased on ${String(selectedRecord.erased_at).slice(0, 10)}`
                    : 'Active within consent period'}
                </span>
              </div>
            </div>

            {selectedRecord.fhir_bundle && !selectedRecord.erased_at ? (
              <div className="stack-sm">
                <h3>Clinical Summary</h3>
                <div className="entity-list">
                  {extractEntrySummaries(selectedRecord.fhir_bundle).map((item) => (
                    <div key={item.key} className="entity-row">
                      <div>
                        <strong>{item.summary}</strong>
                        <div className="muted" style={{ fontSize: '0.82rem' }}>{item.category}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <p className="muted">Clinical record contents are no longer retained past the consent expiry period.</p>
            )}
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
