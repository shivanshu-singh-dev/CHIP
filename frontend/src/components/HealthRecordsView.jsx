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

function mapLinkStatusBadge(linkStatus) {
  if (linkStatus === 'linked') return { tone: 'success', label: 'Linked' };
  if (linkStatus === 'pending') return { tone: 'warning', label: 'Link Pending' };
  return { tone: 'neutral', label: 'Not Linked' };
}

function formatClinicalFieldLabel(key) {
  return String(key)
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/^./, (c) => c.toUpperCase());
}

export default function HealthRecordsView({ api, onNavigate }) {
  const [subTab, setSubTab] = useState('records');
  const [children, setChildren] = useState([]);
  const [careContexts, setCareContexts] = useState([]);
  const [records, setRecords] = useState([]);
  const [dashboard, setDashboard] = useState(null);
  const [selectedRecord, setSelectedRecord] = useState(null);
  const [showTechnicalFhir, setShowTechnicalFhir] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const [recordForm, setRecordForm] = useState({
    childId: '',
    hiType: 'ImmunizationRecord',
    title: 'BCG Childhood Immunisation',
    practitionerName: 'Dr. Ananya Sharma',
    vaccineName: 'BCG Vaccine',
    vaccineCode: '19',
    lotNumber: 'BCG-2026-01',
    doseNumber: '1',
    temperatureC: '36.8',
    heightCm: '75',
    weightKg: '9.4',
    chiefComplaint: 'Routine paediatric follow-up',
    medications: 'Paracetamol 120mg/5ml SOS'
  });

  const [linkForm, setLinkForm] = useState({
    childId: '',
    abhaAddress: '',
    name: '',
    gender: 'M',
    yearOfBirth: '2022',
    careContextReference: '',
    smsPhoneNo: ''
  });

  async function refreshAll() {
    const [chRes, ccRes, recRes, dashRes] = await Promise.all([
      api.getM2Children ? api.getM2Children() : Promise.resolve(null),
      api.getM2CareContexts ? api.getM2CareContexts() : Promise.resolve(null),
      api.getM2Records ? api.getM2Records() : Promise.resolve(null),
      api.getM2Dashboard ? api.getM2Dashboard() : Promise.resolve(null)
    ]);

    if (chRes?.ok) {
      const list = chRes.body?.children || [];
      setChildren(list);
      if (list.length > 0 && !recordForm.childId) {
        setRecordForm((prev) => ({ ...prev, childId: list[0].id }));
        setLinkForm((prev) => ({
          ...prev,
          childId: list[0].id,
          name: list[0].full_name || '',
          gender: list[0].gender || 'M',
          yearOfBirth: list[0].date_of_birth ? String(list[0].date_of_birth).slice(0, 4) : '2022',
          abhaAddress: list[0].child_abha_address || list[0].abha_address || ''
        }));
      }
    }
    if (ccRes?.ok) {
      const ccList = ccRes.body?.careContexts || [];
      setCareContexts(ccList);
      if (ccList.length > 0 && !linkForm.careContextReference) {
        setLinkForm((prev) => ({ ...prev, careContextReference: ccList[0].reference_number }));
      }
    }
    if (recRes?.ok) setRecords(recRes.body?.records || []);
    if (dashRes?.ok) setDashboard(dashRes.body || null);
  }

  useEffect(() => {
    refreshAll();
  }, []);

  function handleSelectLinkChild(childId) {
    const child = children.find((c) => c.id === childId);
    setLinkForm((prev) => ({
      ...prev,
      childId,
      name: child?.full_name || prev.name,
      gender: child?.gender || prev.gender,
      yearOfBirth: child?.date_of_birth ? String(child.date_of_birth).slice(0, 4) : prev.yearOfBirth,
      abhaAddress: child?.child_abha_address || child?.abha_address || prev.abhaAddress
    }));
  }

  async function handleCreateRecord(e) {
    e.preventDefault();
    setBusy(true);
    setErrorMessage('');
    setStatusMessage('');

    let clinicalData = {};
    if (recordForm.hiType === 'ImmunizationRecord') {
      clinicalData = {
        vaccineName: recordForm.vaccineName,
        vaccineCode: recordForm.vaccineCode,
        lotNumber: recordForm.lotNumber,
        doseNumber: Number(recordForm.doseNumber || 1)
      };
    } else if (recordForm.hiType === 'WellnessRecord') {
      clinicalData = {
        temperatureC: Number(recordForm.temperatureC),
        heightCm: Number(recordForm.heightCm),
        weightKg: Number(recordForm.weightKg)
      };
    } else {
      clinicalData = {
        chiefComplaint: recordForm.chiefComplaint,
        medications: recordForm.medications
          .split(',')
          .map((m) => m.trim())
          .filter(Boolean)
      };
    }

    const res = await api.createM2Record({
      childId: recordForm.childId,
      hiType: recordForm.hiType,
      title: recordForm.title,
      practitionerName: recordForm.practitionerName,
      clinicalData
    });
    setBusy(false);

    if (!res?.ok) {
      setErrorMessage(res?.body?.error || 'Could not save clinical health record.');
      return;
    }

    const typeLabel = RECORD_TYPE_LABELS[res.body.healthRecord?.hi_type] || res.body.healthRecord?.hi_type;
    setStatusMessage(
      `Saved ${typeLabel} under care episode ${res.body.careContext?.reference_number}. Clinical validation passed.`
    );
    setSubTab('records');
    await refreshAll();
  }

  async function handleInspectRecord(recordId) {
    setErrorMessage('');
    const res = await api.getM2RecordById(recordId);
    if (!res?.ok) {
      setErrorMessage(res?.body?.error || 'Failed to load clinical record details.');
      return;
    }
    setShowTechnicalFhir(false);
    setSelectedRecord(res.body.record);
  }

  async function handleGenerateLinkToken() {
    setBusy(true);
    setErrorMessage('');
    setStatusMessage('');
    const res = await api.generateM2LinkToken({
      childId: linkForm.childId || undefined,
      abhaAddress: linkForm.abhaAddress,
      name: linkForm.name,
      gender: linkForm.gender,
      yearOfBirth: Number(linkForm.yearOfBirth)
    });
    setBusy(false);
    if (!res?.ok) {
      setErrorMessage(res?.body?.error || 'Could not initiate link authorisation.');
      return;
    }
    setStatusMessage(
      res.body.reused
        ? `Using active link authorisation for ${linkForm.abhaAddress}.`
        : `Link authorisation request submitted for ${linkForm.abhaAddress}. Confirmation will update automatically.`
    );
    await refreshAll();
  }

  async function handleLinkCareContext() {
    setBusy(true);
    setErrorMessage('');
    setStatusMessage('');
    const res = await api.linkM2CareContexts({
      childId: linkForm.childId || undefined,
      abhaAddress: linkForm.abhaAddress,
      careContextReferences: [linkForm.careContextReference]
    });
    setBusy(false);
    if (!res?.ok) {
      setErrorMessage(res?.body?.error || 'Care episode linking request failed.');
      return;
    }
    setStatusMessage(
      `Care episode link request submitted for ${linkForm.careContextReference}. Status remains pending until confirmed by the health network.`
    );
    await refreshAll();
  }

  async function handleNotifyContextUpdate() {
    if (!linkForm.abhaAddress || !linkForm.careContextReference) {
      setErrorMessage('Select an ABHA address and linked care episode first.');
      return;
    }
    const matchingCc = careContexts.find((c) => c.reference_number === linkForm.careContextReference);
    setBusy(true);
    setErrorMessage('');
    setStatusMessage('');
    const res = await api.notifyM2ContextChange({
      abhaAddress: linkForm.abhaAddress,
      careContextReference: linkForm.careContextReference,
      hiTypes: matchingCc?.hi_type ? [matchingCc.hi_type] : ['ImmunizationRecord']
    });
    setBusy(false);
    if (!res?.ok) {
      setErrorMessage(res?.body?.error || 'Could not send record update notification.');
      return;
    }
    setStatusMessage(`Record update notification sent for ${linkForm.careContextReference}.`);
  }

  async function handleSendSmsNotify() {
    if (!linkForm.smsPhoneNo.trim()) {
      setErrorMessage('Enter a 10-digit patient or guardian mobile number.');
      return;
    }
    setBusy(true);
    setErrorMessage('');
    setStatusMessage('');
    const res = await api.sendM2SmsNotify({ phoneNo: linkForm.smsPhoneNo.trim() });
    setBusy(false);
    if (!res?.ok) {
      setErrorMessage(res?.body?.error || 'Could not queue SMS link alert.');
      return;
    }
    setStatusMessage(`SMS discovery notification sent to ${linkForm.smsPhoneNo.trim()}.`);
  }

  const linkRequests = dashboard?.linkRequests || [];

  return (
    <div className="stack">
      <PageHeader
        title="Health Records"
        description="Document paediatric immunisations, wellness checks, and consultations, and link episodes to a patient's ABHA locker."
        actions={
          <div className="button-row">
            <button type="button" className="btn btn-secondary" onClick={refreshAll} disabled={busy}>
              <Icon name="refresh" size={15} />
              <span>Refresh</span>
            </button>
            <button type="button" className="btn btn-primary" onClick={() => setSubTab('create')}>
              <Icon name="plus" size={15} />
              <span>Add Clinical Record</span>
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

      <div className="subtabs" role="tablist" aria-label="Health record workflows">
        <button
          type="button"
          className={`subtab ${subTab === 'records' ? 'active' : ''}`}
          onClick={() => setSubTab('records')}
        >
          Clinical Records ({records.length})
        </button>
        <button
          type="button"
          className={`subtab ${subTab === 'create' ? 'active' : ''}`}
          onClick={() => setSubTab('create')}
        >
          Add Clinical Record
        </button>
        <button
          type="button"
          className={`subtab ${subTab === 'linking' ? 'active' : ''}`}
          onClick={() => setSubTab('linking')}
        >
          Record Linking ({careContexts.length})
        </button>
      </div>

      {subTab === 'records' ? (
        <section className="card">
          <div className="card-header">
            <div className="card-title-group">
              <h2>Documented Care Episodes &amp; Records</h2>
              <p className="card-description">
                All entries are validated against national clinical document standards before becoming available for linking or sharing.
              </p>
            </div>
          </div>

          {records.length === 0 ? (
            <EmptyState
              icon="records"
              title="No clinical records documented yet"
              description="Add an immunisation, wellness check, or outpatient consultation to start building a child's longitudinal record."
              action={
                <button type="button" className="btn btn-primary" onClick={() => setSubTab('create')}>
                  Add Clinical Record
                </button>
              }
            />
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Episode Ref</th>
                    <th>Child</th>
                    <th>Record Type</th>
                    <th>Title</th>
                    <th>ABHA Link Status</th>
                    <th>Validation</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {records.map((r) => {
                    const linkBadge = mapLinkStatusBadge(r.link_status);
                    return (
                      <tr key={r.id}>
                        <td>
                          <code>{r.care_context_reference}</code>
                        </td>
                        <td>{r.child_name}</td>
                        <td>{RECORD_TYPE_LABELS[r.hi_type] || r.hi_type}</td>
                        <td>{r.title}</td>
                        <td>
                          <StatusBadge tone={linkBadge.tone} label={linkBadge.label} />
                        </td>
                        <td>
                          <StatusBadge tone={r.fhir_valid ? 'success' : 'danger'} label={r.fhir_valid ? 'Validated' : 'Needs Review'} />
                        </td>
                        <td>
                          <button type="button" className="btn btn-secondary btn-sm" onClick={() => handleInspectRecord(r.id)}>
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
      ) : null}

      {subTab === 'create' ? (
        <section className="card">
          <div className="card-header">
            <div className="card-title-group">
              <h2>Create Clinical Health Record</h2>
              <p className="card-description">
                Document a clinical visit or vaccination for a registered child patient.
              </p>
            </div>
          </div>

          {children.length === 0 ? (
            <EmptyState
              icon="patients"
              title="Register a child patient first"
              description="You need at least one child patient in the directory before documenting a clinical health record."
              action={
                <button type="button" className="btn btn-primary" onClick={() => onNavigate?.('patients')}>
                  Go to Patients &amp; Identity
                </button>
              }
            />
          ) : (
            <form className="form-grid" onSubmit={handleCreateRecord}>
              <label className="field">
                <span className="field-label">Child Patient</span>
                <select
                  value={recordForm.childId}
                  onChange={(e) => setRecordForm({ ...recordForm, childId: e.target.value })}
                  required
                >
                  {children.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.full_name} ({c.chip_patient_code})
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                <span className="field-label">Record Type</span>
                <select
                  value={recordForm.hiType}
                  onChange={(e) => setRecordForm({ ...recordForm, hiType: e.target.value })}
                >
                  {RECORD_TYPE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                <span className="field-label">Visit / Document Title</span>
                <input
                  value={recordForm.title}
                  onChange={(e) => setRecordForm({ ...recordForm, title: e.target.value })}
                  required
                />
              </label>

              <label className="field">
                <span className="field-label">Attending Clinician</span>
                <input
                  value={recordForm.practitionerName}
                  onChange={(e) => setRecordForm({ ...recordForm, practitionerName: e.target.value })}
                  required
                />
              </label>

              {recordForm.hiType === 'ImmunizationRecord' ? (
                <>
                  <label className="field">
                    <span className="field-label">Vaccine Name</span>
                    <input
                      value={recordForm.vaccineName}
                      onChange={(e) => setRecordForm({ ...recordForm, vaccineName: e.target.value })}
                      required
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">Batch / Lot Number</span>
                    <input
                      value={recordForm.lotNumber}
                      onChange={(e) => setRecordForm({ ...recordForm, lotNumber: e.target.value })}
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">Dose Number</span>
                    <input
                      type="number"
                      min="1"
                      value={recordForm.doseNumber}
                      onChange={(e) => setRecordForm({ ...recordForm, doseNumber: e.target.value })}
                    />
                  </label>
                </>
              ) : null}

              {recordForm.hiType === 'WellnessRecord' ? (
                <>
                  <label className="field">
                    <span className="field-label">Body Temperature (&deg;C)</span>
                    <input
                      type="number"
                      step="0.1"
                      value={recordForm.temperatureC}
                      onChange={(e) => setRecordForm({ ...recordForm, temperatureC: e.target.value })}
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">Height (cm)</span>
                    <input
                      type="number"
                      step="0.1"
                      value={recordForm.heightCm}
                      onChange={(e) => setRecordForm({ ...recordForm, heightCm: e.target.value })}
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">Weight (kg)</span>
                    <input
                      type="number"
                      step="0.1"
                      value={recordForm.weightKg}
                      onChange={(e) => setRecordForm({ ...recordForm, weightKg: e.target.value })}
                    />
                  </label>
                </>
              ) : null}

              {recordForm.hiType === 'OPConsultRecord' ? (
                <>
                  <label className="field">
                    <span className="field-label">Chief Complaint</span>
                    <input
                      value={recordForm.chiefComplaint}
                      onChange={(e) => setRecordForm({ ...recordForm, chiefComplaint: e.target.value })}
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">Prescribed Medications (comma-separated)</span>
                    <input
                      value={recordForm.medications}
                      onChange={(e) => setRecordForm({ ...recordForm, medications: e.target.value })}
                    />
                  </label>
                </>
              ) : null}

              <div className="button-row" style={{ gridColumn: '1 / -1' }}>
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  {busy ? 'Validating & Saving...' : 'Save Clinical Record'}
                </button>
              </div>
            </form>
          )}
        </section>
      ) : null}

      {subTab === 'linking' ? (
        <div className="stack">
          <section className="card">
            <div className="card-header">
              <div className="card-title-group">
                <h2>Link Care Episode to Patient ABHA</h2>
                <p className="card-description">
                  Step 1 requests linking authorisation for a child&apos;s verified ABHA address. Step 2 links the selected care episode once authorised.
                </p>
              </div>
            </div>

            <div className="form-grid">
              <label className="field">
                <span className="field-label">Child Patient</span>
                <select
                  value={linkForm.childId}
                  onChange={(e) => handleSelectLinkChild(e.target.value)}
                >
                  <option value="">-- Select Registered Child --</option>
                  {children.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.full_name} ({c.chip_patient_code})
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                <span className="field-label">Child ABHA Address</span>
                <input
                  placeholder="childname@sbx"
                  value={linkForm.abhaAddress}
                  onChange={(e) => setLinkForm({ ...linkForm, abhaAddress: e.target.value })}
                />
                <span className="field-hint">Separate child ABHA address is required by clinic consent policy.</span>
              </label>

              <label className="field">
                <span className="field-label">Patient Name (as on ABHA)</span>
                <input
                  value={linkForm.name}
                  onChange={(e) => setLinkForm({ ...linkForm, name: e.target.value })}
                />
              </label>

              <label className="field">
                <span className="field-label">Care Episode Reference</span>
                <select
                  value={linkForm.careContextReference}
                  onChange={(e) => setLinkForm({ ...linkForm, careContextReference: e.target.value })}
                >
                  <option value="">-- Select Care Episode --</option>
                  {careContexts.map((cc) => (
                    <option key={cc.id} value={cc.reference_number}>
                      {cc.reference_number} ({RECORD_TYPE_LABELS[cc.hi_type] || cc.hi_type} &mdash; {mapLinkStatusBadge(cc.link_status).label})
                    </option>
                  ))}
                </select>
              </label>

              <div className="button-row" style={{ gridColumn: '1 / -1' }}>
                <button type="button" className="btn btn-secondary" onClick={handleGenerateLinkToken} disabled={busy || !linkForm.abhaAddress}>
                  1. Request Link Authorisation
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handleLinkCareContext}
                  disabled={busy || !linkForm.careContextReference || !linkForm.abhaAddress}
                >
                  <Icon name="link" size={15} />
                  <span>2. Link Care Episode</span>
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={handleNotifyContextUpdate}
                  disabled={busy || !linkForm.careContextReference || !linkForm.abhaAddress}
                >
                  Notify New Data
                </button>
              </div>
            </div>
          </section>

          <section className="card">
            <div className="card-header">
              <div className="card-title-group">
                <h3>Patient SMS Discovery Alert</h3>
                <p className="card-description">Optional notification prompting the parent or guardian to view newly created clinic records.</p>
              </div>
            </div>
            <div className="form-grid">
              <label className="field">
                <span className="field-label">Parent / Guardian Mobile</span>
                <input
                  placeholder="98XXXXXXXX"
                  value={linkForm.smsPhoneNo}
                  onChange={(e) => setLinkForm({ ...linkForm, smsPhoneNo: e.target.value })}
                />
              </label>
              <div className="button-row" style={{ alignSelf: 'end' }}>
                <button type="button" className="btn btn-secondary" onClick={handleSendSmsNotify} disabled={busy}>
                  Send SMS Notification
                </button>
              </div>
            </div>
          </section>

          {linkRequests.length > 0 ? (
            <section className="card">
              <div className="card-header">
                <h3>Recent Linking Requests</h3>
              </div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>ABHA Address</th>
                      <th>Episodes</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {linkRequests.slice(0, 8).map((lr) => (
                      <tr key={lr.id || lr.request_id}>
                        <td>{lr.abha_address}</td>
                        <td>{Array.isArray(lr.care_context_refs) ? lr.care_context_refs.join(', ') : '—'}</td>
                        <td>
                          <StatusBadge
                            tone={lr.status === 'linked' ? 'success' : lr.status === 'refused' ? 'danger' : 'warning'}
                            label={lr.status === 'linked' ? 'Linked' : lr.status === 'refused' ? 'Declined' : 'Awaiting Confirmation'}
                          />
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

      <Modal
        open={Boolean(selectedRecord)}
        onClose={() => {
          setSelectedRecord(null);
          setShowTechnicalFhir(false);
        }}
        title={selectedRecord?.title || 'Clinical Record'}
        subtitle={
          selectedRecord
            ? `${selectedRecord.child_name} · ${RECORD_TYPE_LABELS[selectedRecord.hi_type] || selectedRecord.hi_type}`
            : ''
        }
      >
        {selectedRecord ? (
          <div className="stack">
            <div className="kv-grid">
              <div className="kv-item">
                <span className="kv-label">Care Episode</span>
                <span className="kv-val">
                  <code>{selectedRecord.care_context_reference}</code>
                </span>
              </div>
              <div className="kv-item">
                <span className="kv-label">Attending Clinician</span>
                <span className="kv-val">{selectedRecord.practitioner_name || '—'}</span>
              </div>
              <div className="kv-item">
                <span className="kv-label">Validation Status</span>
                <span className="kv-val">
                  <StatusBadge
                    tone={selectedRecord.fhir_valid ? 'success' : 'danger'}
                    label={selectedRecord.fhir_valid ? 'Validated' : 'Invalid'}
                  />
                </span>
              </div>
              <div className="kv-item">
                <span className="kv-label">Verification Digest</span>
                <span className="kv-val">
                  <code>{selectedRecord.bundle_sha256 ? `${selectedRecord.bundle_sha256.slice(0, 16)}...` : '—'}</code>
                </span>
              </div>
            </div>

            {selectedRecord.clinical_data ? (
              <div className="kv-grid">
                {Object.entries(selectedRecord.clinical_data).map(([k, v]) => (
                  <div key={k} className="kv-item">
                    <span className="kv-label">{formatClinicalFieldLabel(k)}</span>
                    <span className="kv-val">{Array.isArray(v) ? v.join(', ') : String(v)}</span>
                  </div>
                ))}
              </div>
            ) : null}

            <div className="button-row">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setShowTechnicalFhir((prev) => !prev)}
              >
                {showTechnicalFhir ? 'Hide Technical View' : 'Technical View (FHIR Data)'}
              </button>
            </div>

            {showTechnicalFhir ? (
              <div className="stack-sm">
                <p className="muted" style={{ fontSize: '0.82rem' }}>
                  Standard Profile: <code>{selectedRecord.fhir_profile}</code>
                </p>
                <pre className="json-preview">
                  {JSON.stringify(selectedRecord.fhir_bundle, null, 2)}
                </pre>
              </div>
            ) : null}
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
