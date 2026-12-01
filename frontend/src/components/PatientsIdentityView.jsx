import { useEffect, useState } from 'react';
import EnrolPanel from './EnrolPanel.jsx';
import LoginPanel from './LoginPanel.jsx';
import ProfileAndChildPanel from './ProfileAndChildPanel.jsx';
import { Icon } from './ui/Icon.jsx';
import { EmptyState, Modal, PageHeader, StatusBadge } from './ui/Primitives.jsx';

const GENDER_LABELS = {
  M: 'Male',
  F: 'Female',
  O: 'Other'
};

const RELATIONSHIP_LABELS = {
  parent_guardian: 'Parent / Guardian',
  mother: 'Mother',
  father: 'Father',
  legal_guardian: 'Legal Guardian'
};

const RECORD_TYPE_LABELS = {
  ImmunizationRecord: 'Immunisation Record',
  WellnessRecord: 'Child Wellness Check',
  OPConsultRecord: 'Outpatient Consultation'
};

export default function PatientsIdentityView({ api, activeSession, onGuardianSession }) {
  const [subTab, setSubTab] = useState('directory');
  const [patients, setPatients] = useState([]);
  const [records, setRecords] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedPatient, setSelectedPatient] = useState(null);
  const [loading, setLoading] = useState(false);

  async function loadPatients() {
    setLoading(true);
    try {
      const [chRes, recRes] = await Promise.all([
        api.getM2Children ? api.getM2Children() : Promise.resolve(null),
        api.getM2Records ? api.getM2Records() : Promise.resolve(null)
      ]);
      if (chRes?.ok) {
        setPatients(chRes.body?.children || []);
      }
      if (recRes?.ok) {
        setRecords(recRes.body?.records || []);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadPatients();
  }, []);

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredPatients = normalizedQuery
    ? patients.filter(
        (p) =>
          String(p.full_name || '').toLowerCase().includes(normalizedQuery) ||
          String(p.guardian_name || '').toLowerCase().includes(normalizedQuery)
      )
    : patients;

  const relatedRecords = selectedPatient
    ? records.filter((r) => r.child_id === selectedPatient.id)
    : [];

  function getAbhaLinkStatus(patient) {
    if (patient.abha_verified || patient.child_abha_number) {
      return { tone: 'success', label: 'Child ABHA Linked' };
    }
    if (patient.abha_status === 'unavailable') {
      return { tone: 'neutral', label: 'ABHA Unavailable' };
    }
    return { tone: 'neutral', label: 'ABHA Not Linked' };
  }

  return (
    <div className="stack">
      <PageHeader
        title="Patients & Identity"
        description="Manage registered child patient charts, parent or guardian health identities, and family linkages."
        actions={
          <div className="button-row">
            <button type="button" className="btn btn-secondary" onClick={loadPatients} disabled={loading}>
              <Icon name="refresh" size={15} />
              <span>Refresh List</span>
            </button>
            <button type="button" className="btn btn-primary" onClick={() => setSubTab('guardian')}>
              <Icon name="plus" size={15} />
              <span>Add Child Patient</span>
            </button>
          </div>
        }
      />

      <div className="subtabs" role="tablist" aria-label="Patient and identity views">
        <button
          type="button"
          className={`subtab ${subTab === 'directory' ? 'active' : ''}`}
          onClick={() => setSubTab('directory')}
        >
          Patient Directory ({patients.length})
        </button>
        <button
          type="button"
          className={`subtab ${subTab === 'guardian' ? 'active' : ''}`}
          onClick={() => setSubTab('guardian')}
        >
          Parent Account &amp; Children
        </button>
        <button
          type="button"
          className={`subtab ${subTab === 'verify' ? 'active' : ''}`}
          onClick={() => setSubTab('verify')}
        >
          Parent Sign In / Verify ABHA
        </button>
        <button
          type="button"
          className={`subtab ${subTab === 'register' ? 'active' : ''}`}
          onClick={() => setSubTab('register')}
        >
          Create Parent ABHA
        </button>
      </div>

      {subTab === 'directory' ? (
        <section className="card">
          <div className="card-header">
            <div className="card-title-group">
              <h2>Child Patient Directory</h2>
              <p className="card-description">
                Every dependent child patient has an individual clinical chart managed by an authorised parent or guardian while keeping parent and child ABHA identities strictly separate.
              </p>
            </div>
            {patients.length > 0 ? (
              <div className="field" style={{ minWidth: '280px' }}>
                <input
                  type="search"
                  aria-label="Search patients"
                  placeholder="Search by child or guardian name..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
            ) : null}
          </div>

          {patients.length === 0 ? (
            <EmptyState
              icon="patients"
              title="No child patients registered yet"
              description="Register or sign in to a parent or guardian account first, then add a child patient record to begin clinical charting."
              action={
                <div className="button-row" style={{ justifyContent: 'center' }}>
                  <button type="button" className="btn btn-primary" onClick={() => setSubTab('verify')}>
                    Parent Sign In / Register
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={() => setSubTab('register')}>
                    Create Parent ABHA
                  </button>
                </div>
              }
            />
          ) : filteredPatients.length === 0 ? (
            <EmptyState
              icon="patients"
              title="No matching patients found"
              description="Try searching with a different child or guardian name."
            />
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Patient Name</th>
                    <th>DOB &amp; Gender</th>
                    <th>Guardian &amp; Relationship</th>
                    <th>ABHA Linkage</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredPatients.map((p) => {
                    const linkStatus = getAbhaLinkStatus(p);
                    return (
                      <tr key={p.id}>
                        <td><strong>{p.full_name}</strong></td>
                        <td>
                          {String(p.date_of_birth || '').slice(0, 10) || '—'} &middot;{' '}
                          {GENDER_LABELS[p.gender] || p.gender || '—'}
                        </td>
                        <td>
                          {p.guardian_name ? (
                            <div>
                              <div>{p.guardian_name}</div>
                              <div className="muted" style={{ fontSize: '0.82rem' }}>
                                {RELATIONSHIP_LABELS[p.guardian_relationship] || 'Parent / Guardian'}
                              </div>
                            </div>
                          ) : (
                            <span className="muted">Not linked</span>
                          )}
                        </td>
                        <td>
                          <StatusBadge tone={linkStatus.tone} label={linkStatus.label} />
                        </td>
                        <td>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => setSelectedPatient(p)}
                          >
                            <Icon name="eye" size={14} />
                            <span>View Details</span>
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

      {subTab === 'guardian' ? (
        <ProfileAndChildPanel
          api={api}
          activeSession={activeSession}
          onChildLinked={loadPatients}
          onNavigateRegisterParent={() => setSubTab('verify')}
        />
      ) : null}

      {subTab === 'verify' ? (
        <LoginPanel
          api={api}
          onAuthenticated={(session) => {
            onGuardianSession(session);
            setSubTab('guardian');
          }}
        />
      ) : null}

      {subTab === 'register' ? (
        <EnrolPanel
          api={api}
          onEnrolled={(session) => {
            onGuardianSession(session);
          }}
        />
      ) : null}

      <Modal
        open={Boolean(selectedPatient)}
        onClose={() => setSelectedPatient(null)}
        title={selectedPatient?.full_name || 'Patient Details'}
        subtitle="Child patient chart summary"
      >
        {selectedPatient ? (
          <div className="stack">
            <div className="kv-grid">
              <div className="kv-item">
                <span className="kv-label">Date of Birth</span>
                <span className="kv-val">{String(selectedPatient.date_of_birth || '').slice(0, 10) || '—'}</span>
              </div>
              <div className="kv-item">
                <span className="kv-label">Gender</span>
                <span className="kv-val">{GENDER_LABELS[selectedPatient.gender] || selectedPatient.gender || '—'}</span>
              </div>
              <div className="kv-item">
                <span className="kv-label">Guardian / Representative</span>
                <span className="kv-val">{selectedPatient.guardian_name || 'Not linked'}</span>
              </div>
              <div className="kv-item">
                <span className="kv-label">Relationship</span>
                <span className="kv-val">
                  {selectedPatient.guardian_name
                    ? RELATIONSHIP_LABELS[selectedPatient.guardian_relationship] || 'Parent / Guardian'
                    : '—'}
                </span>
              </div>
              <div className="kv-item">
                <span className="kv-label">ABHA Linkage Status</span>
                <span className="kv-val">
                  <StatusBadge
                    tone={getAbhaLinkStatus(selectedPatient).tone}
                    label={getAbhaLinkStatus(selectedPatient).label}
                  />
                </span>
              </div>
              <div className="kv-item">
                <span className="kv-label">Chart Registered On</span>
                <span className="kv-val">
                  {selectedPatient.created_at ? String(selectedPatient.created_at).slice(0, 10) : 'Active'}
                </span>
              </div>
            </div>

            <div className="stack-sm">
              <h3>Related Health Records ({relatedRecords.length})</h3>
              {relatedRecords.length === 0 ? (
                <p className="muted">No health records documented for this patient yet.</p>
              ) : (
                <div className="entity-list">
                  {relatedRecords.slice(0, 8).map((rec) => (
                    <div key={rec.id} className="entity-row">
                      <div>
                        <strong>{rec.title}</strong>
                        <div className="muted" style={{ fontSize: '0.82rem' }}>
                          {RECORD_TYPE_LABELS[rec.hi_type] || rec.hi_type} &middot;{' '}
                          {rec.recorded_at ? String(rec.recorded_at).slice(0, 10) : '—'}
                        </div>
                      </div>
                      <StatusBadge
                        tone={rec.link_status === 'linked' ? 'success' : 'neutral'}
                        label={rec.link_status === 'linked' ? 'Active' : 'Available'}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
