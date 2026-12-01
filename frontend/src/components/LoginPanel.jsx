import { useEffect, useState } from 'react';
import { AlertBanner, StatusBadge } from './ui/Primitives.jsx';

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
      setErrorMessage(res.body?.error || 'Could not send verification code.');
      return;
    }

    setAuthSession(res.body);
    setCooldown(res.body?.resendCooldownSeconds || 60);
    setTxStatus('success');
    setStatusMessage(res.body?.maskedMessage || 'Verification code sent.');
  }

  async function handleResend() {
    if (!authSession?.authSessionId) return;
    setErrorMessage('');
    setTxStatus('pending');
    const res = await api.resendLoginOtp(authSession.authSessionId);
    if (!res.ok) {
      setTxStatus('failed');
      setErrorMessage(res.body?.error || 'Could not resend verification code.');
      return;
    }
    setAuthSession(res.body);
    setCooldown(res.body?.resendCooldownSeconds || 60);
    setTxStatus('success');
    setStatusMessage(res.body?.maskedMessage || 'Verification code resent.');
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
      setErrorMessage(res.body?.error || 'Verification failed.');
      return;
    }

    setAuthSession(res.body);
    setTxStatus('success');
    if (res.body.step === 'select_account') {
      setStatusMessage('Verification code confirmed. Select the guardian identity to continue.');
      return;
    }

    setStatusMessage(res.body?.message || 'Guardian identity verified.');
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
      setErrorMessage(res.body?.error || 'Could not complete guardian identity selection.');
      return;
    }
    setAuthSession(res.body);
    setTxStatus('success');
    setStatusMessage(res.body?.message || 'Guardian identity verified.');
    onAuthenticated?.({
      authSessionId: res.body.authSessionId,
      guardian: {
        id: res.body.guardianId,
        abhaNumber: res.body.abhaNumber,
        preferredAbhaAddress: res.body.preferredAbhaAddress
      }
    });
  }

  const badgeTone =
    txStatus === 'failed'
      ? 'danger'
      : txStatus === 'pending'
        ? 'warning'
        : authSession?.abhaNumber
          ? 'success'
          : 'neutral';
  const badgeLabel =
    txStatus === 'pending'
      ? 'Verifying'
      : txStatus === 'failed'
        ? 'Needs Attention'
        : authSession?.abhaNumber
          ? 'Identity Verified'
          : authSession
            ? 'Awaiting OTP'
            : 'Ready';

  return (
    <section className="card">
      <div className="card-header">
        <div className="card-title-group">
          <h2>Verify Existing Guardian Identity</h2>
          <p className="card-description">
            Verify an existing parent or guardian ABHA identity using Aadhaar or Mobile OTP.
          </p>
        </div>
        <StatusBadge tone={badgeTone} label={badgeLabel} />
      </div>

      <div className="subtabs" role="tablist" aria-label="Verification method">
        <button
          type="button"
          className={`subtab ${method === 'aadhaar' ? 'active' : ''}`}
          onClick={() => switchMethod('aadhaar')}
        >
          Aadhaar Verification
        </button>
        <button
          type="button"
          className={`subtab ${method === 'mobile' ? 'active' : ''}`}
          onClick={() => switchMethod('mobile')}
        >
          Mobile Verification
        </button>
      </div>

      <div className="stack">
        {errorMessage ? <AlertBanner tone="danger">{errorMessage}</AlertBanner> : null}
        {statusMessage ? <AlertBanner tone="success">{statusMessage}</AlertBanner> : null}

        {!authSession ? (
          <form onSubmit={handleSendOtp} className="stack">
            <label className="field">
              <span className="field-label">
                {method === 'aadhaar' ? 'Aadhaar Number (12 digits)' : 'Registered Mobile Number (10 digits)'}
                <span className="field-required">*</span>
              </span>
              <input
                type={method === 'aadhaar' ? 'password' : 'tel'}
                inputMode="numeric"
                maxLength={method === 'aadhaar' ? 12 : 10}
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder={method === 'aadhaar' ? '12-digit Aadhaar number' : '10-digit mobile number'}
                required
              />
            </label>
            <div className="button-row">
              <button type="submit" className="btn btn-primary" disabled={txStatus === 'pending'}>
                {txStatus === 'pending' ? 'Sending...' : 'Send Verification Code'}
              </button>
            </div>
          </form>
        ) : authSession.step === 'otp_sent' ? (
          <form onSubmit={handleVerifyOtp} className="stack">
            <label className="field">
              <span className="field-label">
                6-Digit Verification Code <span className="field-required">*</span>
              </span>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={otp}
                onChange={(e) => setOtp(e.target.value)}
                placeholder="Enter 6-digit OTP"
              />
            </label>
            <div className="button-row">
              <button
                type="submit"
                className="btn btn-primary"
                disabled={txStatus === 'pending' || otp.trim().length !== 6}
              >
                Confirm Verification Code
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={handleResend}
                disabled={txStatus === 'pending' || cooldown > 0 || authSession.resendsRemaining === 0}
              >
                {cooldown > 0
                  ? `Resend Code (${cooldown}s)`
                  : `Resend Code (${authSession.resendsRemaining} left)`}
              </button>
            </div>
          </form>
        ) : authSession.step === 'select_account' ? (
          <div className="stack-sm">
            <p className="muted">Multiple identities are linked to this mobile number. Select the guardian:</p>
            {(authSession.accounts || []).map((acc) => (
              <div key={acc.ABHANumber} className="entity-row">
                <div>
                  <strong>{acc.name || acc.ABHANumber}</strong>
                  <div className="muted">
                    {acc.ABHANumber} {acc.preferredAbhaAddress ? `· ${acc.preferredAbhaAddress}` : ''}
                  </div>
                </div>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => handleSelectAccount(acc.ABHANumber)}>
                  Select Guardian
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className="stack">
            <div className="kv-grid">
              <div className="kv-item">
                <span className="kv-label">Verified Guardian ABHA Number</span>
                <span className="kv-val">{authSession.abhaNumber}</span>
              </div>
              <div className="kv-item">
                <span className="kv-label">ABHA Address</span>
                <span className="kv-val">{authSession.preferredAbhaAddress || 'Not assigned'}</span>
              </div>
            </div>
            <div className="button-row">
              <button type="button" className="btn btn-secondary" onClick={() => switchMethod(method)}>
                Verify Another Guardian
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
