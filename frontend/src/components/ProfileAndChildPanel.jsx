import { useEffect, useState } from 'react';
import { Icon } from './ui/Icon.jsx';
import { AlertBanner, EmptyState, StatusBadge } from './ui/Primitives.jsx';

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

export default function ProfileAndChildPanel({ api, activeSession, onChildLinked }) {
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
      setErrorMessage(res.body?.error || 'Could not load updated identity details.');
      return;
    }

    setGuardian(res.body.guardian);
    setChildren(res.body.children || []);
    setTxStatus('success');
    setStatusMessage('Guardian identity details updated.');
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
      setErrorMessage(res.body?.error || 'Could not register child record.');
      return;
    }

    const saved = res.body.child;
    setChildren((prev) => (prev.some((c) => c.id === saved.id) ? prev : [saved, ...prev]));
    setChildName('');
    setChildDob('');
    setTxStatus('success');
    setStatusMessage(
      res.body.created
        ? `Child patient "${saved.fullName}" registered and linked to guardian.`
        : `Existing child patient "${saved.fullName}" linked to guardian.`
    );
    onChildLinked?.();
  }

  return (
    <section className="card">
      <div className="card-header">
        <div className="card-title-group">
          <h2>Guardian Identity &amp; Linked Child Patients</h2>
          <p className="card-description">
            Child patient charts stay separate from a parent or guardian&apos;s personal ABHA identity.
          </p>
        </div>
        {guardian ? (
          <StatusBadge
            tone={guardian.kycVerified ? 'success' : 'warning'}
            label={guardian.kycVerified ? 'Active' : 'Awaiting approval'}
          />
        ) : null}
      </div>

      <div className="stack">
        {errorMessage ? <AlertBanner tone="danger">{errorMessage}</AlertBanner> : null}
        {statusMessage ? <AlertBanner tone="success">{statusMessage}</AlertBanner> : null}

        {!guardian ? (
          <EmptyState
            icon="patients"
            title="No active guardian identity selected"
            description="Verify an existing guardian or register an ABHA identity first to view profile details and link child patient records."
          />
        ) : (
          <>
            <div className="kv-grid">
              <div className="kv-item">
                <span className="kv-label">Guardian Name</span>
                <span className="kv-val">{guardian.fullName || 'Available after details refresh'}</span>
              </div>
              <div className="kv-item">
                <span className="kv-label">Verification Status</span>
                <span className="kv-val">{guardian.kycVerified ? 'Verified' : 'Awaiting approval'}</span>
              </div>
              <div className="kv-item">
                <span className="kv-label">Health Identity Link</span>
                <span className="kv-val">Active Guardian Anchor</span>
              </div>
            </div>

            {activeSession?.authSessionId || activeSession?.enrolmentId ? (
              <div className="button-row">
                <button type="button" className="btn btn-secondary btn-sm" onClick={handleSyncProfile}>
                  <Icon name="refresh" size={14} />
                  <span>Refresh Identity Details</span>
                </button>
              </div>
            ) : null}

            {guardian.id ? (
              <form onSubmit={handleRegisterChild} className="stack">
                <h3>Add &amp; Link Child Patient</h3>
                <div className="form-grid">
                  <label className="field">
                    <span className="field-label">
                      Child Full Name <span className="field-required">*</span>
                    </span>
                    <input
                      type="text"
                      required
                      value={childName}
                      onChange={(e) => setChildName(e.target.value)}
                      placeholder="Full legal name"
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">
                      Date of Birth <span className="field-required">*</span>
                    </span>
                    <input
                      type="date"
                      required
                      value={childDob}
                      onChange={(e) => setChildDob(e.target.value)}
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">Gender</span>
                    <select value={childGender} onChange={(e) => setChildGender(e.target.value)}>
                      <option value="M">Male</option>
                      <option value="F">Female</option>
                      <option value="O">Other</option>
                    </select>
                  </label>
                  <label className="field">
                    <span className="field-label">Guardian Relationship</span>
                    <select value={relationship} onChange={(e) => setRelationship(e.target.value)}>
                      <option value="parent_guardian">Parent / Guardian</option>
                      <option value="mother">Mother</option>
                      <option value="father">Father</option>
                      <option value="legal_guardian">Legal Guardian</option>
                    </select>
                  </label>
                </div>
                <div className="button-row">
                  <button type="submit" className="btn btn-primary" disabled={txStatus === 'pending'}>
                    <Icon name="plus" size={16} />
                    <span>Add &amp; Link Child Patient</span>
                  </button>
                </div>
              </form>
            ) : null}

            <div>
              <h3>Linked Children ({children.length})</h3>
              {children.length === 0 ? (
                <p className="muted">No child patients have been linked to this guardian yet.</p>
              ) : (
                <div className="entity-list">
                  {children.map((c) => (
                    <div key={c.id} className="entity-row">
                      <div>
                        <strong>{c.fullName}</strong>
                        <div className="muted">
                          DOB: {String(c.dateOfBirth).slice(0, 10)} &middot;{' '}
                          {GENDER_LABELS[c.gender] || c.gender} &middot;{' '}
                          {RELATIONSHIP_LABELS[c.relationship] || c.relationship || 'Parent / Guardian'}
                        </div>
                      </div>
                      <StatusBadge
                        tone="success"
                        label={c.childAbhaNumber ? 'Child Identity Active' : 'Guardian Identity Linked'}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
