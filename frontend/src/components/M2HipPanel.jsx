import { useEffect, useState } from 'react';
import * as defaultApi from '../api/client.js';

export default function M2HipPanel({ api = defaultApi }) {
  const [children, setChildren] = useState([]);
  const [careContexts, setCareContexts] = useState([]);
  const [records, setRecords] = useState([]);
  const [dashboard, setDashboard] = useState(null);
  const [selectedRecord, setSelectedRecord] = useState(null);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const [recordForm, setRecordForm] = useState({
    childId: '',
    hiType: 'ImmunizationRecord',
    title: 'BCG Childhood Immunization',
    practitionerName: 'Dr. Ananya Sharma',
    vaccineName: 'BCG Vaccine',
    vaccineCode: '19',
    lotNumber: 'BCG-2026-01',
    doseNumber: '1',
    temperatureC: '36.8',
    heightCm: '75',
    weightKg: '9.4',
    chiefComplaint: 'Routine pediatric follow-up',
    medications: 'Paracetamol 120mg/5ml SOS'
  });

  const [linkForm, setLinkForm] = useState({
    childId: '',
    abhaAddress: '',
    name: '',
    gender: 'M',
    yearOfBirth: '2022',
    careContextReference: ''
  });

  async function refreshAll() {
    const [chRes, ccRes, recRes, dashRes] = await Promise.all([
      api.getM2Children(),
      api.getM2CareContexts(),
      api.getM2Records(),
      api.getM2Dashboard()
    ]);

    if (chRes.ok) {
      const list = chRes.body.children || [];
      setChildren(list);
      if (list.length > 0 && !recordForm.childId) {
        setRecordForm((prev) => ({ ...prev, childId: list[0].id }));
        setLinkForm((prev) => ({
          ...prev,
          childId: list[0].id,
          name: list[0].full_name || '',
          gender: list[0].gender || 'M',
          yearOfBirth: list[0].date_of_birth ? String(list[0].date_of_birth).slice(0, 4) : '2022',
          abhaAddress: list[0].abha_address || ''
        }));
      }
    }
    if (ccRes.ok) {
      const ccList = ccRes.body.careContexts || [];
      setCareContexts(ccList);
      if (ccList.length > 0 && !linkForm.careContextReference) {
        setLinkForm((prev) => ({ ...prev, careContextReference: ccList[0].reference_number }));
      }
    }
    if (recRes.ok) {
      setRecords(recRes.body.records || []);
    }
    if (dashRes.ok) {
      setDashboard(dashRes.body);
    }
  }

  useEffect(() => {
    refreshAll();
  }, []);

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

    if (!res.ok) {
      setErrorMessage(res.body?.error || 'Failed to create health record.');
      return;
    }

    setStatusMessage(
      `Created ${res.body.healthRecord.hi_type} and care context ${res.body.careContext.reference_number} (FHIR R4 validated).`
    );
    await refreshAll();
  }

  async function handleInspectRecord(recordId) {
    setErrorMessage('');
    const res = await api.getM2RecordById(recordId);
    if (!res.ok) {
      setErrorMessage(res.body?.error || 'Failed to load health record details.');
      return;
    }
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
    if (!res.ok) {
      setErrorMessage(res.body?.error || 'Link token request failed.');
      return;
    }
    setStatusMessage(
      res.body.reused
        ? `Reused active link token for ${linkForm.abhaAddress}.`
        : `Link token request accepted (202), requestId: ${res.body.requestId}. Waiting for callback.`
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
    if (!res.ok) {
      setErrorMessage(res.body?.error || 'Care context linking failed.');
      return;
    }
    setStatusMessage(`Care context linking accepted (202), requestId: ${res.body.requestId}.`);
    await refreshAll();
  }

  const readiness = dashboard?.readiness;
  const unlinkedCount = careContexts.filter((c) => c.link_status === 'unlinked').length;

  return (
    <div className="stack">
      <section className="card">
        <div className="card-header">
          <h2>M2 — HIP Readiness & Care Context Summary</h2>
          <button type="button" className="secondary" onClick={refreshAll} disabled={busy}>
            Refresh M2 State
          </button>
        </div>
        {readiness && (
          <div className="status-grid">
            <div>
              <strong>HIP Facility ID:</strong> {readiness.hipId || 'Not configured'}
            </div>
            <div>
              <strong>Callback URL:</strong> {readiness.bridgeCallbackUrl || 'Not registered'}
            </div>
            <div>
              <strong>Care Contexts:</strong> {careContexts.length} total ({unlinkedCount} unlinked)
            </div>
            <div>
              <strong>Health Records:</strong> {records.length} FHIR-validated bundles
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
        <h2>1. Create Child Health Record & Care Context (FHIR R4 v6.5.0)</h2>
        {children.length === 0 ? (
          <p className="muted">
            No children registered yet. Register a child under a verified guardian in M1 first.
          </p>
        ) : (
          <form className="form-grid" onSubmit={handleCreateRecord}>
            <label>
              Child
              <select
                value={recordForm.childId}
                onChange={(e) => setRecordForm({ ...recordForm, childId: e.target.value })}
              >
                {children.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.full_name} ({c.gender})
                  </option>
                ))}
              </select>
            </label>
            <label>
              HI Type (M2 Core Scope)
              <select
                value={recordForm.hiType}
                onChange={(e) => setRecordForm({ ...recordForm, hiType: e.target.value })}
              >
                <option value="ImmunizationRecord">ImmunizationRecord</option>
                <option value="WellnessRecord">WellnessRecord</option>
                <option value="OPConsultRecord">OPConsultRecord</option>
              </select>
            </label>
            <label>
              Record Title
              <input
                value={recordForm.title}
                onChange={(e) => setRecordForm({ ...recordForm, title: e.target.value })}
                required
              />
            </label>
            <label>
              Practitioner Name
              <input
                value={recordForm.practitionerName}
                onChange={(e) => setRecordForm({ ...recordForm, practitionerName: e.target.value })}
                required
              />
            </label>

            {recordForm.hiType === 'ImmunizationRecord' && (
              <>
                <label>
                  Vaccine Name
                  <input
                    value={recordForm.vaccineName}
                    onChange={(e) => setRecordForm({ ...recordForm, vaccineName: e.target.value })}
                  />
                </label>
                <label>
                  CVX Code
                  <input
                    value={recordForm.vaccineCode}
                    onChange={(e) => setRecordForm({ ...recordForm, vaccineCode: e.target.value })}
                  />
                </label>
                <label>
                  Lot Number
                  <input
                    value={recordForm.lotNumber}
                    onChange={(e) => setRecordForm({ ...recordForm, lotNumber: e.target.value })}
                  />
                </label>
              </>
            )}

            {recordForm.hiType === 'WellnessRecord' && (
              <>
                <label>
                  Temperature (C)
                  <input
                    type="number"
                    step="0.1"
                    value={recordForm.temperatureC}
                    onChange={(e) => setRecordForm({ ...recordForm, temperatureC: e.target.value })}
                  />
                </label>
                <label>
                  Height (cm)
                  <input
                    type="number"
                    step="0.1"
                    value={recordForm.heightCm}
                    onChange={(e) => setRecordForm({ ...recordForm, heightCm: e.target.value })}
                  />
                </label>
                <label>
                  Weight (kg)
                  <input
                    type="number"
                    step="0.1"
                    value={recordForm.weightKg}
                    onChange={(e) => setRecordForm({ ...recordForm, weightKg: e.target.value })}
                  />
                </label>
              </>
            )}

            {recordForm.hiType === 'OPConsultRecord' && (
              <>
                <label>
                  Chief Complaint
                  <input
                    value={recordForm.chiefComplaint}
                    onChange={(e) => setRecordForm({ ...recordForm, chiefComplaint: e.target.value })}
                  />
                </label>
                <label>
                  Medications (comma-separated)
                  <input
                    value={recordForm.medications}
                    onChange={(e) => setRecordForm({ ...recordForm, medications: e.target.value })}
                  />
                </label>
              </>
            )}

            <div className="actions">
              <button type="submit" disabled={busy}>
                Generate, Validate & Save FHIR Record
              </button>
            </div>
          </form>
        )}
      </section>

      <section className="card">
        <h2>2. Stored Care Contexts & FHIR Bundle Inspector</h2>
        {records.length === 0 ? (
          <p className="muted">No clinical health records created yet.</p>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>Care Context Ref</th>
                <th>Child</th>
                <th>HI Type</th>
                <th>Title</th>
                <th>Link Status</th>
                <th>FHIR Valid</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {records.map((r) => (
                <tr key={r.id}>
                  <td><code>{r.care_context_reference}</code></td>
                  <td>{r.child_name}</td>
                  <td>{r.hi_type}</td>
                  <td>{r.title}</td>
                  <td>{r.link_status}</td>
                  <td>{r.fhir_valid ? 'Valid' : 'Invalid'}</td>
                  <td>
                    <button type="button" className="secondary" onClick={() => handleInspectRecord(r.id)}>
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
            <h3>FHIR DocumentBundle Inspector — {selectedRecord.title}</h3>
            <p>
              <strong>Profile:</strong> <code>{selectedRecord.fhir_profile}</code> |{' '}
              <strong>SHA-256:</strong> <code>{selectedRecord.bundle_sha256.slice(0, 16)}...</code>
            </p>
            <pre className="json-preview">
              {JSON.stringify(selectedRecord.fhir_bundle, null, 2)}
            </pre>
          </div>
        )}
      </section>

      <section className="card">
        <h2>3. HIP-Initiated Linking & ABDM Consents / Transfers</h2>
        <div className="form-grid">
          <label>
            Target Child ABHA Address
            <input
              placeholder="child@sbx"
              value={linkForm.abhaAddress}
              onChange={(e) => setLinkForm({ ...linkForm, abhaAddress: e.target.value })}
            />
          </label>
          <label>
            Name
            <input
              value={linkForm.name}
              onChange={(e) => setLinkForm({ ...linkForm, name: e.target.value })}
            />
          </label>
          <label>
            Care Context Reference
            <select
              value={linkForm.careContextReference}
              onChange={(e) => setLinkForm({ ...linkForm, careContextReference: e.target.value })}
            >
              <option value="">-- Select Care Context --</option>
              {careContexts.map((cc) => (
                <option key={cc.id} value={cc.reference_number}>
                  {cc.reference_number} ({cc.hi_type} — {cc.link_status})
                </option>
              ))}
            </select>
          </label>
          <div className="actions">
            <button type="button" onClick={handleGenerateLinkToken} disabled={busy}>
              Generate / Reuse Link Token
            </button>
            <button type="button" onClick={handleLinkCareContext} disabled={busy || !linkForm.careContextReference}>
              Link Care Context (HIP)
            </button>
          </div>
        </div>

        {dashboard && (
          <div className="status-grid" style={{ marginTop: '1rem' }}>
            <div>
              <strong>Link Tokens:</strong> {dashboard.linkTokens?.length || 0}
            </div>
            <div>
              <strong>Link Exchanges:</strong> {dashboard.linkRequests?.length || 0}
            </div>
            <div>
              <strong>Consents Received:</strong> {dashboard.consents?.length || 0}
            </div>
            <div>
              <strong>HI Data Transfers:</strong> {dashboard.dataRequests?.length || 0}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
