import { useEffect, useState } from 'react';

export default function LoginPanel({ api, onAuthenticated }) {
  const [method, setMethod] = useState('aadhaar');
  const [identifier, setIdentifier] = useState('');
  const [otp, setOtp] = useState('');
  const [authSession, setAuthSession] = useState(null);
  const [txStatus, setTxStatus] = useState('idle');
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return undefined;
    const timer = setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  function switchMethod(nextMethod) {
    setMethod(nextMethod);
    setIdentifier('');
    setOtp('');
    setAuthSession(null);
    setErrorMessage('');
    setStatusMessage('');
    setTxStatus('idle');
  }

  async function handleSendOtp(e) {
    e.preventDefault();
    setErrorMessage('');
    setStatusMessage('');
    setTxStatus('pending');

    const res = await api.requestLoginOtp(method, identifier.trim());
    if (!res.ok) {
      setTxStatus('failed');
      setErrorMessage(res.body?.error || 'Failed to initiate login OTP.');
      return;
    }

    setAuthSession(res.body);
    setCooldown(res.body?.resendCooldownSeconds || 60);
    setTxStatus('success');
    setStatusMessage(res.body?.maskedMessage || 'OTP sent.');
  }

  async function handleResend() {
    if (!authSession?.authSessionId) return;
    setErrorMessage('');
    setTxStatus('pending');
    const res = await api.resendLoginOtp(authSession.authSessionId);
    if (!res.ok) {
      setTxStatus('failed');
      setErrorMessage(res.body?.error || 'Failed to resend login OTP.');
      return;
    }
    setAuthSession(res.body);
    setCooldown(res.body?.resendCooldownSeconds || 60);
    setTxStatus('success');
    setStatusMessage(res.body?.maskedMessage || 'OTP resent.');
  }

  async function handleVerifyOtp(e) {
    e.preventDefault();
    if (!authSession?.authSessionId) return;
    setErrorMessage('');
    setStatusMessage('');
    setTxStatus('pending');

    const res = await api.verifyLoginOtp(method, authSession.authSessionId, otp.trim());
    if (!res.ok) {
      setTxStatus('failed');
      setErrorMessage(res.body?.error || 'OTP verification failed.');
      return;
    }

    setAuthSession(res.body);
    setTxStatus('success');
    if (res.body.step === 'select_account') {
      setStatusMessage('OTP verified. Select the guardian ABHA account to continue.');
      return;
    }

    setStatusMessage(res.body?.message || 'ABHA login successful.');
    onAuthenticated?.({
      authSessionId: res.body.authSessionId,
      guardian: {
        id: res.body.guardianId,
        abhaNumber: res.body.abhaNumber,
        preferredAbhaAddress: res.body.preferredAbhaAddress
      }
    });
  }

  async function handleSelectAccount(abhaNumber) {
    if (!authSession?.authSessionId) return;
    setErrorMessage('');
    setTxStatus('pending');
    const res = await api.selectMobileLoginAccount(authSession.authSessionId, abhaNumber);
    if (!res.ok) {
      setTxStatus('failed');
      setErrorMessage(res.body?.error || 'Failed to complete user selection.');
      return;
    }
    setAuthSession(res.body);
    setTxStatus('success');
    setStatusMessage(res.body?.message || 'ABHA login completed.');
    onAuthenticated?.({
      authSessionId: res.body.authSessionId,
      guardian: {
        id: res.body.guardianId,
        abhaNumber: res.body.abhaNumber,
        preferredAbhaAddress: res.body.preferredAbhaAddress
      }
    });
  }

  return (
    <section className="card">
      <div className="card-header">
        <h2>Parent / Guardian ABHA Login</h2>
        <span className={`badge badge-${txStatus === 'idle' ? 'pending' : txStatus}`}>
          {txStatus}
        </span>
      </div>

      <div className="button-row" style={{ marginBottom: '1rem' }}>
        <button
          type="button"
          className={method === 'aadhaar' ? '' : 'secondary'}
          onClick={() => switchMethod('aadhaar')}
        >
          Aadhaar OTP Login
        </button>
        <button
          type="button"
          className={method === 'mobile' ? '' : 'secondary'}
          onClick={() => switchMethod('mobile')}
        >
          Mobile OTP Login
        </button>
      </div>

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

      {!authSession ? (
        <form onSubmit={handleSendOtp} className="stack">
          <label>
            {method === 'aadhaar' ? 'Aadhaar Number (12 digits)' : 'Registered Mobile (10 digits)'}
            <input
              type={method === 'aadhaar' ? 'password' : 'tel'}
              inputMode="numeric"
              maxLength={method === 'aadhaar' ? 12 : 10}
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder={method === 'aadhaar' ? '12-digit Aadhaar' : '10-digit mobile'}
            />
          </label>
          <button type="submit" disabled={txStatus === 'pending'}>
            Send Login OTP
          </button>
        </form>
      ) : authSession.step === 'otp_sent' ? (
        <form onSubmit={handleVerifyOtp} className="stack">
          <label>
            Enter 6-digit OTP
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              value={otp}
              onChange={(e) => setOtp(e.target.value)}
            />
          </label>
          <div className="button-row">
            <button type="submit" disabled={txStatus === 'pending' || otp.trim().length !== 6}>
              Verify Login OTP
            </button>
            <button
              type="button"
              className="secondary"
              onClick={handleResend}
              disabled={txStatus === 'pending' || cooldown > 0 || authSession.resendsRemaining === 0}
            >
              {cooldown > 0
                ? `Resend OTP (${cooldown}s)`
                : `Resend OTP (${authSession.resendsRemaining} left)`}
            </button>
          </div>
        </form>
      ) : authSession.step === 'select_account' ? (
        <div className="stack">
          <p>Select the ABHA account to sign in:</p>
          {(authSession.accounts || []).map((acc) => (
            <div key={acc.ABHANumber} className="account-row">
              <div>
                <strong>{acc.name || acc.ABHANumber}</strong>
                <div className="meta">
                  {acc.ABHANumber} {acc.preferredAbhaAddress ? `· ${acc.preferredAbhaAddress}` : ''}
                </div>
              </div>
              <button type="button" onClick={() => handleSelectAccount(acc.ABHANumber)}>
                Select
              </button>
            </div>
          ))}
        </div>
      ) : (
        <div className="stack">
          <p>
            <strong>Authenticated ABHA:</strong> {authSession.abhaNumber}
          </p>
          <p>
            <strong>Preferred ABHA Address:</strong>{' '}
            {authSession.preferredAbhaAddress || 'Not set'}
          </p>
          <button type="button" className="secondary" onClick={() => switchMethod(method)}>
            Sign in another guardian
          </button>
        </div>
      )}
    </section>
  );
}
