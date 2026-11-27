import { useEffect, useState } from 'react';

export default function ProfileAndChildPanel({ api, activeSession }) {
  const [guardian, setGuardian] = useState(activeSession?.guardian || null);
  const [children, setChildren] = useState([]);
  const [childName, setChildName] = useState('');
  const [childDob, setChildDob] = useState('');
  const [childGender, setChildGender] = useState('M');
  const [relationship, setRelationship] = useState('parent_guardian');
  const [txStatus, setTxStatus] = useState('idle');
  const [errorMessage, setErrorMessage] = useState('');
  const [statusMessage, setStatusMessage] = useState('');

  useEffect(() => {
    setGuardian(activeSession?.guardian || null);
    if (activeSession?.guardian?.id) {
      api
        .getGuardianSummary(activeSession.guardian.id)
        .then((res) => {
          if (res?.ok && res.body) {
            setGuardian(res.body.guardian);
            setChildren(res.body.children || []);
          }
        })
        .catch(() => {});
    }
  }, [activeSession, api]);

  async function handleSyncProfile() {
    if (!activeSession?.authSessionId && !activeSession?.enrolmentId) return;
    setErrorMessage('');
    setStatusMessage('');
    setTxStatus('pending');

    const res = await api.syncAbhaProfile({
      authSessionId: activeSession.authSessionId || null,
      enrolmentId: activeSession.enrolmentId || null
    });

    if (!res.ok) {
      setTxStatus('failed');
      setErrorMessage(res.body?.error || 'Failed to sync ABHA profile.');
      return;
    }

    setGuardian(res.body.guardian);
    setChildren(res.body.children || []);
    setTxStatus('success');
    setStatusMessage('ABHA profile synced and persisted.');
  }

  async function handleRegisterChild(e) {
    e.preventDefault();
    if (!guardian?.id) return;
    setErrorMessage('');
    setStatusMessage('');
    setTxStatus('pending');

    const res = await api.registerChildForGuardian(guardian.id, {
      fullName: childName.trim(),
      dateOfBirth: childDob,
      gender: childGender,
      relationship
    });

    if (!res.ok) {
      setTxStatus('failed');
      setErrorMessage(res.body?.error || 'Failed to register child record.');
      return;
    }

    const saved = res.body.child;
    setChildren((prev) => (prev.some((c) => c.id === saved.id) ? prev : [saved, ...prev]));
    setChildName('');
    setChildDob('');
    setTxStatus('success');
    setStatusMessage(
      res.body.created
        ? `Child record ${saved.chipPatientCode} created and linked to guardian.`
        : `Existing child record ${saved.chipPatientCode} matched and linked.`
    );
  }

  return (
    <section className="card">
      <div className="card-header">
        <h2>Guardian ABHA Profile &amp; Child Association</h2>
        <span className={`badge badge-${txStatus === 'idle' ? 'pending' : txStatus}`}>
          {txStatus}
        </span>
      </div>

      <p className="notice">
        Guardian ABHA is used strictly as the verified parent/guardian anchor. Child ABHA remains
        unassigned until NHA Government-integrator approval is confirmed.
      </p>

      {errorMessage ? (
        <div className="alert alert-error" role="alert">
          {errorMessage}
        </div>
      ) : null}
      {statusMessage ? (
        <div className="alert alert-success" role="status">
          {statusMessage}
        </div>
      ) : null}

      {!guardian ? (
        <p className="meta">
          Complete Parent/Guardian Enrolment or Login first to load or associate child records.
        </p>
      ) : (
        <div className="stack">
          <div className="profile-summary">
            <div>
              <strong>Guardian ABHA Number:</strong> {guardian.abhaNumber}
            </div>
            <div>
              <strong>Preferred ABHA Address:</strong>{' '}
              {guardian.preferredAbhaAddress || 'Not assigned'}
            </div>
            <div>
              <strong>Name:</strong> {guardian.fullName || 'Synced on profile fetch'}
            </div>
            <div>
              <strong>KYC Verified:</strong> {guardian.kycVerified ? 'Yes' : 'No / Pending'}
            </div>
          </div>

          {activeSession?.authSessionId || activeSession?.enrolmentId ? (
            <div className="button-row">
              <button type="button" className="secondary" onClick={handleSyncProfile}>
                Sync Live ABHA Profile
              </button>
            </div>
          ) : null}

          {guardian.id ? (
            <form onSubmit={handleRegisterChild} className="stack">
              <h3>Link Internal Child Patient Record</h3>
              <div className="form-grid">
                <label>
                  Child Full Name
                  <input
                    type="text"
                    required
                    value={childName}
                    onChange={(e) => setChildName(e.target.value)}
                  />
                </label>
                <label>
                  Date of Birth
                  <input
                    type="date"
                    required
                    value={childDob}
                    onChange={(e) => setChildDob(e.target.value)}
                  />
                </label>
                <label>
                  Gender
                  <select value={childGender} onChange={(e) => setChildGender(e.target.value)}>
                    <option value="M">Male (M)</option>
                    <option value="F">Female (F)</option>
                    <option value="O">Other (O)</option>
                  </select>
                </label>
                <label>
                  Guardian Relationship
                  <input
                    type="text"
                    value={relationship}
                    onChange={(e) => setRelationship(e.target.value)}
                  />
                </label>
              </div>
              <button type="submit" disabled={txStatus === 'pending'}>
                Register &amp; Link Child Record
              </button>
            </form>
          ) : null}

          <div>
            <h3>Linked Children ({children.length})</h3>
            {children.length === 0 ? (
              <p className="meta">No child records linked to this guardian yet.</p>
            ) : (
              <ul className="list">
                {children.map((c) => (
                  <li key={c.id}>
                    <strong>{c.fullName}</strong> ({c.chipPatientCode}) · {c.gender} ·{' '}
                    {String(c.dateOfBirth).slice(0, 10)} · Child ABHA:{' '}
                    {c.childAbhaNumber || 'Unassigned (Guardian Anchor)'}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
