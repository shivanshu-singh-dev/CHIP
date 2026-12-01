import { useEffect, useState } from 'react';
import * as defaultApi from './api/client.js';
import EnrolPanel from './components/EnrolPanel.jsx';
import LoginPanel from './components/LoginPanel.jsx';
import ProfileAndChildPanel from './components/ProfileAndChildPanel.jsx';
import M2HipPanel from './components/M2HipPanel.jsx';
import M3HiuPanel from './components/M3HiuPanel.jsx';
import M4RegistryPanel from './components/M4RegistryPanel.jsx';

function StatusBadge({ state, label }) {
  return <span className={`badge badge-${state}`}>{label}</span>;
}

export default function App({ api = defaultApi, fetcher = null }) {
  const effectiveApi = fetcher
    ? { ...defaultApi, loadFoundationStatus: fetcher }
    : api;

  const [tab, setTab] = useState('enrol');
  const [state, setState] = useState('pending');
  const [data, setData] = useState(null);
  const [errorMessage, setErrorMessage] = useState('');
  const [activeSession, setActiveSession] = useState(null);
  const [operatorInfo, setOperatorInfo] = useState(null);
  const [opCreds, setOpCreds] = useState({ username: '', password: '' });
  const [opError, setOpError] = useState('');

  async function refresh() {
    setState('pending');
    setErrorMessage('');
    try {
      const [result, opRes] = await Promise.all([
        effectiveApi.loadFoundationStatus(),
        effectiveApi.getOperatorMe ? effectiveApi.getOperatorMe() : Promise.resolve(null)
      ]);
      setData(result);
      if (opRes?.ok) setOperatorInfo(opRes.body);
      setState('success');
    } catch {
      setErrorMessage('Unable to reach CHIP backend service.');
      setState('failed');
    }
  }

  async function handleOperatorAuth(e) {
    e.preventDefault();
    setOpError('');
    const action = operatorInfo?.needsBootstrap ? effectiveApi.registerOperator : effectiveApi.loginOperator;
    const res = await action({ username: opCreds.username, password: opCreds.password });
    if (!res.ok) {
      setOpError(res.body?.error || 'Operator authentication failed.');
      return;
    }
    if (operatorInfo?.needsBootstrap) {
      await effectiveApi.loginOperator({ username: opCreds.username, password: opCreds.password });
    }
    setOpCreds({ username: '', password: '' });
    await refresh();
  }

  async function handleOperatorLogout() {
    await effectiveApi.logoutOperator?.();
    await refresh();
  }

  useEffect(() => {
    refresh();
  }, []);

  const healthOk = Boolean(data?.health?.ok);
  const dbConnected = Boolean(data?.db?.ok && data?.db?.body?.status === 'connected');
  const capabilities = data?.capabilities?.body || null;

  function handleGuardianSession(sessionInfo) {
    setActiveSession(sessionInfo);
  }

  return (
    <main className="container">
      <header className="hero">
        <p className="eyebrow">ABDM HIE-CM v3 Sandbox Prototype — Milestones M1–M4</p>
        <h1>CHIP — Child Health Infrastructure Platform</h1>
        <p className="subtitle">
          Parent/Guardian ABHA enrolment, authentication, profile sync, and internal child record
          association. All ABDM tokens and secrets remain strictly on the Express backend.
        </p>
      </header>

      <section className="toolbar">
        <div>
          <strong>System Status: </strong>
          <StatusBadge
            state={state}
            label={
              state === 'pending'
                ? 'Pending'
                : state === 'success'
                  ? 'Loaded'
                  : 'Connection Failed'
            }
          />
        </div>
        <button type="button" onClick={refresh} disabled={state === 'pending'}>
          Refresh Status
        </button>
      </section>

      {errorMessage ? (
        <section className="alert alert-error" role="alert">
          {errorMessage}
        </section>
      ) : null}

      {operatorInfo?.authEnabled ? (
        <section className="card" style={{ marginBottom: '1rem' }}>
          {operatorInfo.authenticated ? (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>
                <strong>Operator Session:</strong> {operatorInfo.operator?.username} ({operatorInfo.operator?.role})
              </span>
              <button type="button" className="secondary" onClick={handleOperatorLogout}>
                Sign Out
              </button>
            </div>
          ) : (
            <form className="form-grid" onSubmit={handleOperatorAuth}>
              <label>
                {operatorInfo.needsBootstrap ? 'Bootstrap Admin Username' : 'Operator Username'}
                <input
                  value={opCreds.username}
                  onChange={(e) => setOpCreds({ ...opCreds, username: e.target.value })}
                  required
                />
              </label>
              <label>
                Password (min 8 chars)
                <input
                  type="password"
                  value={opCreds.password}
                  onChange={(e) => setOpCreds({ ...opCreds, password: e.target.value })}
                  required
                />
              </label>
              <div className="actions">
                <button type="submit">
                  {operatorInfo.needsBootstrap ? 'Create Admin & Sign In' : 'Sign In'}
                </button>
              </div>
              {opError ? <p className="notice error">{opError}</p> : null}
            </form>
          )}
        </section>
      ) : null}

      <section className="grid">
        <article className="card">
          <h2>Backend Service</h2>
          <p>
            Status:{' '}
            <StatusBadge
              state={state === 'pending' ? 'pending' : healthOk ? 'success' : 'failed'}
              label={state === 'pending' ? 'Checking' : healthOk ? 'Healthy' : 'Unavailable'}
            />
          </p>
          <p className="meta">
            OpenAPI Docs: <a href="http://localhost:4000/api-docs">/api-docs</a>
          </p>
        </article>

        <article className="card">
          <h2>PostgreSQL (Native Windows)</h2>
          <p>
            Status:{' '}
            <StatusBadge
              state={state === 'pending' ? 'pending' : dbConnected ? 'success' : 'failed'}
              label={
                state === 'pending'
                  ? 'Checking'
                  : dbConnected
                    ? `Connected (${data?.db?.body?.database || 'chip'})`
                    : 'Not Connected'
              }
            />
          </p>
          {!dbConnected && data?.db?.body?.reason ? (
            <p className="meta">{data.db.body.reason}</p>
          ) : null}
        </article>

        <article className="card">
          <h2>M1 Identity &amp; Guardrails</h2>
          {capabilities ? (
            <ul className="list">
              <li>
                Identity Strategy: <strong>{capabilities.identityStrategy}</strong>
              </li>
              <li>
                Integrator Classification:{' '}
                <strong>{capabilities.integratorClassification}</strong>
              </li>
              <li>
                Consent Wording Finalised:{' '}
                <strong>{capabilities.consentWordingsFinalized ? 'Yes' : 'Pending WombTo18'}</strong>
              </li>
              <li>
                Dedicated Child ABHA:{' '}
                <strong>
                  {capabilities.childAbhaEnabled ? 'Enabled' : 'Disabled (Pending NHA Approval)'}
                </strong>
              </li>
              <li>
                Sandbox Credentials:{' '}
                <strong>
                  {capabilities.sandboxCredentialsConfigured ? 'Configured' : 'Pending Receipt'}
                </strong>
              </li>
            </ul>
          ) : (
            <p className="meta">Waiting for backend capability metadata.</p>
          )}
        </article>
      </section>

      <nav className="tabs" aria-label="M1 Workflows">
        <button
          type="button"
          className={tab === 'enrol' ? '' : 'secondary'}
          onClick={() => setTab('enrol')}
        >
          1. Enrol Guardian (Aadhaar OTP)
        </button>
        <button
          type="button"
          className={tab === 'login' ? '' : 'secondary'}
          onClick={() => setTab('login')}
        >
          2. Login Guardian (Aadhaar / Mobile)
        </button>
        <button
          type="button"
          className={tab === 'profile' ? '' : 'secondary'}
          onClick={() => setTab('profile')}
        >
          3. Profile &amp; Child Association
        </button>
        <button
          type="button"
          className={tab === 'm2' ? '' : 'secondary'}
          onClick={() => setTab('m2')}
        >
          4. Health Records &amp; HIP (M2)
        </button>
        <button
          type="button"
          className={tab === 'm3' ? '' : 'secondary'}
          onClick={() => setTab('m3')}
        >
          5. Consent &amp; Health Exchange (M3)
        </button>
        <button
          type="button"
          className={tab === 'm4' ? '' : 'secondary'}
          onClick={() => setTab('m4')}
        >
          6. HPR &amp; HFR Registries (M4)
        </button>
      </nav>

      {tab === 'enrol' ? (
        <EnrolPanel api={effectiveApi} onEnrolled={handleGuardianSession} />
      ) : null}
      {tab === 'login' ? (
        <LoginPanel api={effectiveApi} onAuthenticated={handleGuardianSession} />
      ) : null}
      {tab === 'profile' ? (
        <ProfileAndChildPanel api={effectiveApi} activeSession={activeSession} />
      ) : null}
      {tab === 'm2' ? <M2HipPanel api={effectiveApi} /> : null}
      {tab === 'm3' ? <M3HiuPanel api={effectiveApi} /> : null}
      {tab === 'm4' ? <M4RegistryPanel api={effectiveApi} /> : null}
    </main>
  );
}
