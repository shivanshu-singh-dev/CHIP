import { useState } from 'react';
import { Icon } from './ui/Icon.jsx';
import { AlertBanner, PageHeader, StatusBadge } from './ui/Primitives.jsx';

const ROLE_LABELS = {
  admin: 'Administrator',
  clinician: 'Clinician',
  staff: 'Clinic Staff',
  operator: 'Clinic Staff'
};

export default function SettingsView({ api, operatorInfo, onLogout }) {
  const [subTab, setSubTab] = useState('account');
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  const [newUserForm, setNewUserForm] = useState({
    username: '',
    password: '',
    role: 'staff'
  });

  const [clinicPrefs, setClinicPrefs] = useState(() => {
    try {
      const saved = window.localStorage.getItem('chip_clinic_prefs');
      if (saved) return JSON.parse(saved);
    } catch {
      // Ignore storage access restrictions
    }
    return {
      organisationName: 'Child Health Clinic',
      defaultSpecialty: 'Paediatrics & Immunisation',
      appointmentReminderWindow: '24_hours',
      dateDisplayFormat: 'YYYY-MM-DD'
    };
  });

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
      setErrorMessage(res?.body?.error || 'Could not create clinic team account.');
      return;
    }
    const roleLabel = ROLE_LABELS[newUserForm.role] || 'Clinic Staff';
    setStatusMessage(`Created new ${roleLabel} account cleanly.`);
    setNewUserForm({ username: '', password: '', role: 'staff' });
  }

  function handleSavePreferences(e) {
    e.preventDefault();
    setErrorMessage('');
    try {
      window.localStorage.setItem('chip_clinic_prefs', JSON.stringify(clinicPrefs));
    } catch {
      // Ignore storage errors
    }
    setStatusMessage('Clinic preferences saved.');
  }

  const roleLabel = ROLE_LABELS[operatorInfo?.operator?.role] || 'Clinic Staff';

  return (
    <div className="stack">
      <PageHeader
        title="Settings"
        description="Manage your clinic account, workspace preferences, organisation profile, and staff access."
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
          className={`subtab ${subTab === 'organisation' ? 'active' : ''}`}
          onClick={() => setSubTab('organisation')}
        >
          Organisation &amp; Preferences
        </button>
        <button
          type="button"
          className={`subtab ${subTab === 'team' ? 'active' : ''}`}
          onClick={() => setSubTab('team')}
        >
          Team Access
        </button>
      </div>

      {subTab === 'account' ? (
        <section className="card">
          <div className="card-header">
            <div className="card-title-group">
              <h2>Account Profile</h2>
              <p className="card-description">Your current clinic workspace role and session status.</p>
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
              <span className="kv-label">Assigned Role</span>
              <span className="kv-val">{roleLabel}</span>
            </div>
            <div className="kv-item">
              <span className="kv-label">Account Status</span>
              <span className="kv-val">
                <StatusBadge
                  tone={operatorInfo?.authenticated ? 'success' : 'neutral'}
                  label={operatorInfo?.authenticated ? 'Active' : 'Standard Access'}
                />
              </span>
            </div>
            <div className="kv-item">
              <span className="kv-label">Clinical Privacy</span>
              <span className="kv-val">Patient-authorised access enforced</span>
            </div>
          </div>
        </section>
      ) : null}

      {subTab === 'organisation' ? (
        <div className="stack">
          <section className="card">
            <div className="card-header">
              <div className="card-title-group">
                <h2>Organisation Information &amp; Preferences</h2>
                <p className="card-description">Configure ordinary clinic display preferences and care practice details.</p>
              </div>
            </div>
            <form className="form-grid" onSubmit={handleSavePreferences}>
              <label className="field">
                <span className="field-label">Clinic / Organisation Name</span>
                <input
                  value={clinicPrefs.organisationName}
                  onChange={(e) => setClinicPrefs({ ...clinicPrefs, organisationName: e.target.value })}
                  required
                />
              </label>
              <label className="field">
                <span className="field-label">Primary Care Focus</span>
                <input
                  value={clinicPrefs.defaultSpecialty}
                  onChange={(e) => setClinicPrefs({ ...clinicPrefs, defaultSpecialty: e.target.value })}
                  required
                />
              </label>
              <label className="field">
                <span className="field-label">Immunisation Follow-Up Notice</span>
                <select
                  value={clinicPrefs.appointmentReminderWindow}
                  onChange={(e) => setClinicPrefs({ ...clinicPrefs, appointmentReminderWindow: e.target.value })}
                >
                  <option value="24_hours">24 hours prior</option>
                  <option value="48_hours">48 hours prior</option>
                  <option value="7_days">7 days prior</option>
                </select>
              </label>
              <label className="field">
                <span className="field-label">Clinical Date Format</span>
                <select
                  value={clinicPrefs.dateDisplayFormat}
                  onChange={(e) => setClinicPrefs({ ...clinicPrefs, dateDisplayFormat: e.target.value })}
                >
                  <option value="YYYY-MM-DD">YYYY-MM-DD</option>
                  <option value="DD-MM-YYYY">DD-MM-YYYY</option>
                </select>
              </label>
              <div className="button-row" style={{ gridColumn: '1 / -1' }}>
                <button type="submit" className="btn btn-primary">
                  Save Preferences
                </button>
              </div>
            </form>
          </section>
        </div>
      ) : null}

      {subTab === 'team' ? (
        <section className="card">
          <div className="card-header">
            <div className="card-title-group">
              <h2>Add Clinic Staff or Administrator</h2>
              <p className="card-description">Create a workspace account for another clinician, staff member, or administrator.</p>
            </div>
          </div>
          <form className="form-grid" onSubmit={handleCreateOperator} autoComplete="off">
            <label className="field">
              <span className="field-label">New Username</span>
              <input
                autoComplete="off"
                placeholder="Enter username"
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
                <option value="clinician">Clinician</option>
                <option value="admin">Administrator</option>
              </select>
            </label>
            <label className="field">
              <span className="field-label">Password</span>
              <input
                type="password"
                autoComplete="new-password"
                value={newUserForm.password}
                onChange={(e) => setNewUserForm({ ...newUserForm, password: e.target.value })}
                minLength={8}
                required
              />
              <span className="field-hint">Minimum 8 characters.</span>
            </label>
            <div className="button-row" style={{ gridColumn: '1 / -1' }}>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                Create Account
              </button>
            </div>
          </form>
        </section>
      ) : null}
    </div>
  );
}
