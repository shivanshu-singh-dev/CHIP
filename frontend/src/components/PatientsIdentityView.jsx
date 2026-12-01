import { useEffect, useState } from 'react';
import EnrolPanel from './EnrolPanel.jsx';
import LoginPanel from './LoginPanel.jsx';
import ProfileAndChildPanel from './ProfileAndChildPanel.jsx';
import { Icon } from './ui/Icon.jsx';
import { EmptyState, PageHeader, StatusBadge } from './ui/Primitives.jsx';

export default function PatientsIdentityView({ api, activeSession, onGuardianSession }) {
  const [subTab, setSubTab] = useState('directory');
  const [patients, setPatients] = useState([]);
  const [loading, setLoading] = useState(false);

  async function loadPatients() {
    setLoading(true);
    const res = await api.getM2Children();
    setLoading(false);
    if (res?.ok) {
      setPatients(res.body?.children || []);
    }
  }

  useEffect(() => {
    loadPatients();
  }, []);

  return (
    <div className="stack">
      <PageHeader
        title="Patients & Identity"
        description="Manage registered child patient charts, parent or guardian ABHA identities, and family linkages."
        actions={
          <div className="button-row">
            <button type="button" className="btn btn-secondary" onClick={loadPatients} disabled={loading}>
              <Icon name="refresh" size={15} />
              <span>Refresh List</span>
            </button>
            <button type="button" className="btn btn-primary" onClick={() => setSubTab('register')}>
              <Icon name="plus" size={15} />
              <span>Register ABHA Identity</span>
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
          Guardian &amp; Link Child
        </button>
        <button
          type="button"
          className={`subtab ${subTab === 'verify' ? 'active' : ''}`}
          onClick={() => setSubTab('verify')}
        >
          Verify Identity / Sign In
        </button>
        <button
          type="button"
          className={`subtab ${subTab === 'register' ? 'active' : ''}`}
          onClick={() => setSubTab('register')}
        >
          Register ABHA Identity
        </button>
      </div>

      {subTab === 'directory' ? (
        <section className="card">
          <div className="card-header">
            <div className="card-title-group">
              <h2>Child Patient Directory</h2>
              <p className="card-description">
                Every child patient has an independent clinical chart ID, anchored to an authorised parent or guardian where linked.
              </p>
            </div>
          </div>

          {patients.length === 0 ? (
            <EmptyState
              icon="patients"
              title="No child patients registered yet"
              description="Verify or register a guardian ABHA identity first, then add a child patient record to begin clinical charting."
              action={
                <div className="button-row" style={{ justifyContent: 'center' }}>
                  <button type="button" className="btn btn-primary" onClick={() => setSubTab('verify')}>
                    Verify Guardian Identity
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={() => setSubTab('register')}>
                    Register ABHA Identity
                  </button>
                </div>
              }
            />
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Patient Name</th>
                    <th>CHIP Chart ID</th>
                    <th>DOB &amp; Gender</th>
                    <th>Child ABHA</th>
                    <th>Linked Guardian</th>
                  </tr>
                </thead>
                <tbody>
                  {patients.map((p) => (
                    <tr key={p.id}>
                      <td><strong>{p.full_name}</strong></td>
                      <td><code>{p.chip_patient_code}</code></td>
                      <td>{String(p.date_of_birth || '').slice(0, 10)} · {p.gender}</td>
                      <td>
                        <StatusBadge
                          tone={p.child_abha_number ? 'success' : 'neutral'}
                          label={p.child_abha_number || 'Unassigned'}
                        />
                      </td>
                      <td>
                        {p.guardian_name ? (
                          <div>
                            <div>{p.guardian_name}</div>
                            {p.guardian_abha_address ? (
                              <div className="muted"><code>{p.guardian_abha_address}</code></div>
                            ) : null}
                          </div>
                        ) : (
                          <span className="muted">Not linked</span>
                        )}
                      </td>
                    </tr>
                  ))}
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
    </div>
  );
}
