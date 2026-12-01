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

export default function ProfileAndChildPanel({
  api,
  activeSession,
  onChildLinked,
  onNavigateRegisterParent
}) {
  const [guardiansList, setGuardiansList] = useState([]);
  const [selectedGuardianId, setSelectedGuardianId] = useState(activeSession?.guardian?.id || '');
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
    if (api.listGuardians) {
      api
        .listGuardians()
        .then((res) => {
          if (res?.ok && Array.isArray(res.body?.guardians)) {
            setGuardiansList(res.body.guardians);
            if (!selectedGuardianId && !activeSession?.guardian?.id && res.body.guardians.length > 0) {
              setSelectedGuardianId(res.body.guardians[0].id);
            }
          }
        })
        .catch(() => {});
    }
  }, [api]);

  useEffect(() => {
    if (activeSession?.guardian?.id) {
      setSelectedGuardianId(activeSession.guardian.id);
      setGuardian(activeSession.guardian);
    }
  }, [activeSession]);

  useEffect(() => {
    const targetId = selectedGuardianId || activeSession?.guardian?.id;
    if (!targetId) {
      setGuardian(null);
      setChildren([]);
      return;
    }
    api
      .getGuardianSummary(targetId)
      .then((res) => {
        if (res?.ok && res.body) {
          setGuardian(res.body.guardian);
          setChildren(res.body.children || []);
        }
      })
      .catch(() => {});
  }, [selectedGuardianId, activeSession, api]);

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
    if (!guardian?.id) {
      setTxStatus('failed');
      setErrorMessage('Please sign in or register a parent or guardian account before registering a child patient.');
      return;
    }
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
      guardian?.id
        ? `Child patient "${saved.fullName}" registered in CHIP and linked to parent account.`
        : `Child patient "${saved.fullName}" registered in CHIP.`
    );
    onChildLinked?.();
  }

  async function handleRequestChildAbha(child) {
    setErrorMessage('');
    setStatusMessage('');
    setTxStatus('pending');
    const res = await api.enrolChildAbha(child.id, {
      guardianId: guardian?.id || null,
      authSessionId: activeSession?.authSessionId || null,
      enrolmentId: activeSession?.enrolmentId || null,
      parentConsent: true
    });
    if (!res.ok) {
      setTxStatus('failed');
      setErrorMessage(
        res.body?.error ||
          'Child ABHA creation is not available under the current programme configuration. Your child remains registered in CHIP.'
      );
      setChildren((prev) =>
        prev.map((c) => (c.id === child.id && !c.abhaVerified ? { ...c, abhaStatus: 'unavailable' } : c))
      );
      return;
    }
    setTxStatus('success');
    setStatusMessage(res.body?.message || 'Child ABHA created and linked.');
    setChildren((prev) =>
      prev.map((c) =>
        c.id === child.id ? { ...c, abhaStatus: 'linked', abhaVerified: true } : c
      )
    );
    onChildLinked?.();
  }

  return (
    <section className="card">
      <div className="card-header">
        <div className="card-title-group">
          <h2>Parent Account &amp; Dependent Child Patients</h2>
          <p className="card-description">
            Manage dependent child patient charts separately from the parent or guardian&apos;s own ABHA identity.
          </p>
        </div>
        {guardian ? (
          <StatusBadge
            tone={guardian.abhaLinked || guardian.kycVerified ? 'success' : 'neutral'}
            label={guardian.abhaLinked || guardian.kycVerified ? 'Parent ABHA Linked' : 'Parent Account Active'}
          />
        ) : null}
      </div>

      <div className="stack">
        {errorMessage ? <AlertBanner tone="danger">{errorMessage}</AlertBanner> : null}
        {statusMessage ? <AlertBanner tone="success">{statusMessage}</AlertBanner> : null}

        {guardiansList.length === 0 && !guardian?.id ? (
          <EmptyState
            icon="patients"
            title="No parent or guardian registered yet"
            description="Register a parent or guardian account first, then add and manage dependent child patients."
            action={
              onNavigateRegisterParent ? (
                <button type="button" className="btn btn-primary" onClick={onNavigateRegisterParent}>
                  Register New Parent / Guardian
                </button>
              ) : null
            }
          />
        ) : (
          <>
            <div className="form-grid">
              <label className="field">
                <span className="field-label">
                  Select Registered Parent / Guardian <span className="field-required">*</span>
                </span>
                <select
                  required
                  value={selectedGuardianId || guardian?.id || ''}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === '__NEW_PARENT__') {
                      onNavigateRegisterParent?.();
                      return;
                    }
                    setSelectedGuardianId(val);
                  }}
                >
                  <option value="" disabled>
                    Choose a parent or guardian...
                  </option>
                  {(guardiansList.length > 0 ? guardiansList : guardian ? [guardian] : []).map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.fullName || 'Parent Account'}
                      {g.abhaLinked || g.kycVerified ? ' (ABHA Linked)' : g.mobileVerified ? ' (Mobile Verified)' : ''}
                    </option>
                  ))}
                  {onNavigateRegisterParent ? (
                    <option value="__NEW_PARENT__">+ Register New Parent / Guardian...</option>
                  ) : null}
                </select>
              </label>
              {onNavigateRegisterParent ? (
                <div className="field" style={{ justifyContent: 'flex-end' }}>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={onNavigateRegisterParent}
                  >
                    <Icon name="plus" size={15} />
                    <span>Register New Parent</span>
                  </button>
                </div>
              ) : null}
            </div>

            {guardian ? (
              <div className="kv-grid">
                <div className="kv-item">
                  <span className="kv-label">Parent / Guardian Name</span>
                  <span className="kv-val">{guardian.fullName || 'Parent Account'}</span>
                </div>
                <div className="kv-item">
                  <span className="kv-label">Parent Account Status</span>
                  <span className="kv-val">{guardian.mobileVerified ? 'Mobile Verified' : 'Active'}</span>
                </div>
                <div className="kv-item">
                  <span className="kv-label">Parent&apos;s Own ABHA</span>
                  <span className="kv-val">{guardian.abhaLinked || guardian.kycVerified ? 'Linked to Parent' : 'Not Linked Yet'}</span>
                </div>
              </div>
            ) : null}

            {activeSession?.authSessionId || activeSession?.enrolmentId ? (
              <div className="button-row">
                <button type="button" className="btn btn-secondary btn-sm" onClick={handleSyncProfile}>
                  <Icon name="refresh" size={14} />
                  <span>Refresh Parent Identity Details</span>
                </button>
              </div>
            ) : null}

            <form onSubmit={handleRegisterChild} className="stack">
              <h3>Add Child to Parent Account</h3>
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
                  <span>Add Child to Parent Account</span>
                </button>
              </div>
            </form>

            <div>
              <h3>Dependent Children ({children.length})</h3>
              {children.length === 0 ? (
                <p className="muted">No child patients registered under this parent account yet.</p>
              ) : (
                <div className="entity-list">
                  {children.map((c) => {
                    const childAbhaBadge =
                      c.abhaVerified || c.childAbhaNumber
                        ? { tone: 'success', label: 'Child ABHA Linked' }
                        : c.abhaStatus === 'unavailable'
                          ? { tone: 'neutral', label: 'ABHA Unavailable' }
                          : { tone: 'neutral', label: 'ABHA Not Linked' };
                    return (
                      <div key={c.id} className="entity-row">
                        <div>
                          <strong>{c.fullName}</strong>
                          <div className="muted">
                            DOB: {String(c.dateOfBirth).slice(0, 10)} &middot;{' '}
                            {GENDER_LABELS[c.gender] || c.gender} &middot;{' '}
                            {RELATIONSHIP_LABELS[c.relationship] || c.relationship || 'Parent / Guardian'}
                          </div>
                        </div>
                        <div className="button-row">
                          <StatusBadge tone="success" label="Registered in CHIP" />
                          <StatusBadge tone={childAbhaBadge.tone} label={childAbhaBadge.label} />
                          {!c.abhaVerified && !c.childAbhaNumber && api.enrolChildAbha ? (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => handleRequestChildAbha(c)}
                              disabled={txStatus === 'pending'}
                            >
                              Check Child ABHA
                            </button>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
