import { useState } from 'react';
import { Icon } from './ui/Icon.jsx';
import { AlertBanner } from './ui/Primitives.jsx';

export default function AuthGate({ api, needsBootstrap, onAuthenticated }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  async function handleSubmit(e) {
    e.preventDefault();
    setErrorMessage('');

    const cleanUser = username.trim();
    if (cleanUser.length < 3) {
      setErrorMessage('Username must be at least 3 characters.');
      return;
    }
    if (password.length < 8) {
      setErrorMessage('Password must be at least 8 characters.');
      return;
    }
    if (needsBootstrap && password !== confirmPassword) {
      setErrorMessage('Passwords do not match.');
      return;
    }

    setBusy(true);
    try {
      if (needsBootstrap) {
        const regRes = await api.registerOperator({ username: cleanUser, password });
        if (!regRes?.ok) {
          setErrorMessage(regRes?.body?.error || 'Could not complete administrator setup.');
          return;
        }
      }
      const loginRes = await api.loginOperator({ username: cleanUser, password });
      if (!loginRes?.ok) {
        setErrorMessage(loginRes?.body?.error || 'Invalid username or password.');
        return;
      }
      setPassword('');
      setConfirmPassword('');
      await onAuthenticated?.();
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-screen">
      <section className="auth-card" aria-labelledby="auth-heading">
        <div className="auth-header">
          <div className="brand-mark">
            <Icon name="brand" size={20} />
          </div>
          <h1 id="auth-heading">
            {needsBootstrap ? 'First-Time Administrator Setup' : 'Sign in to CHIP'}
          </h1>
          <p>
            {needsBootstrap
              ? 'Create the initial administrator account to secure patient health records and clinical workflows.'
              : 'Child Health Infrastructure Platform — Enter your clinic operator credentials to continue.'}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="stack">
          {errorMessage ? <AlertBanner tone="danger">{errorMessage}</AlertBanner> : null}

          <label className="field">
            <span className="field-label">
              {needsBootstrap ? 'Administrator Username' : 'Username'}
              <span className="field-required">*</span>
            </span>
            <input
              type="text"
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="e.g. clinic.admin"
              required
            />
          </label>

          <label className="field">
            <span className="field-label">
              Password <span className="field-required">*</span>
            </span>
            <input
              type="password"
              autoComplete={needsBootstrap ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Minimum 8 characters"
              required
            />
          </label>

          {needsBootstrap ? (
            <label className="field">
              <span className="field-label">
                Confirm Password <span className="field-required">*</span>
              </span>
              <input
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter password"
                required
              />
            </label>
          ) : null}

          <button type="submit" className="btn btn-primary" disabled={busy}>
            <Icon name="lock" size={16} />
            <span>
              {busy
                ? 'Please wait...'
                : needsBootstrap
                  ? 'Create Administrator & Continue'
                  : 'Sign In'}
            </span>
          </button>
        </form>
      </section>
    </main>
  );
}
