import { useEffect, useState } from 'react';
import { loadFoundationStatus } from './api/client.js';

function StatusBadge({ state, label }) {
  return <span className={`badge badge-${state}`}>{label}</span>;
}

export default function App({ fetcher = loadFoundationStatus }) {
  const [state, setState] = useState('pending');
  const [data, setData] = useState(null);
  const [errorMessage, setErrorMessage] = useState('');

  async function refresh() {
    setState('pending');
    setErrorMessage('');
    try {
      const result = await fetcher();
      setData(result);
      setState('success');
    } catch {
      setErrorMessage('Unable to reach CHIP backend service.');
      setState('failed');
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  const healthOk = Boolean(data?.health?.ok);
  const dbConnected = Boolean(data?.db?.ok && data?.db?.body?.status === 'connected');
  const capabilities = data?.capabilities?.body || null;

  return (
    <main className="container">
      <header className="hero">
        <p className="eyebrow">ABDM HIE-CM v3 Sandbox Prototype</p>
        <h1>CHIP — Child Health Infrastructure Platform</h1>
        <p className="subtitle">
          Phase 1 foundation console. All ABDM gateway calls and secrets remain strictly on the
          Express backend.
        </p>
      </header>

      <section className="toolbar">
        <div>
          <strong>System Poll State: </strong>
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
    </main>
  );
}
