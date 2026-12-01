import { useEffect, useState } from 'react';
import { AlertBanner, StatusBadge } from './ui/Primitives.jsx';

export default function LoginPanel({ api, onAuthenticated }) {
  const [method, setMethod] = useState('chip_login');
  const [fullName, setFullName] = useState('');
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
    setFullName('');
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

    let res;
    if (method === 'chip_register') {
      res = await api.requestAccountRegisterOtp({
        fullName: fullName.trim(),
        mobile: identifier.trim()
      });
    } else if (method === 'chip_login') {
      res = await api.requestAccountLoginOtp({
        mobile: identifier.trim()
      });
    } else {
      res = await api.requestLoginOtp(method, identifier.trim());
    }

    setIdentifier('');
    if (!res.ok) {
      setTxStatus('failed');
      setErrorMessage(res.body?.error || 'Could not send verification code.');
      return;
    }

    setAuthSession({
      ...res.body,
      step: res.body?.step || 'otp_sent',
      isChipAccount: method === 'chip_register' || method === 'chip_login'
    });
    setCooldown(res.body?.resendCooldownSeconds || 60);
    setTxStatus('success');
    setStatusMessage(res.body?.message || res.body?.maskedMessage || 'Verification code sent.');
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
    setErrorMessage('');
    setStatusMessage('');
    setTxStatus('pending');

    if (method === 'chip_register' || method === 'chip_login') {
      if (!authSession?.challengeId) return;
      const fn =
        method === 'chip_register' ? api.verifyAccountRegisterOtp : api.verifyAccountLoginOtp;
      const res = await fn({ challengeId: authSession.challengeId, otp: otp.trim() });
      setOtp('');
      if (!res.ok) {
        setTxStatus('failed');
        setErrorMessage(res.body?.error || 'Verification failed.');
        return;
      }
      setAuthSession({ ...res.body, step: 'authenticated' });
      setTxStatus('success');
      setStatusMessage(res.body?.message || 'Parent account verified.');
      onAuthenticated?.({
        accountSessionId: res.body.accountSessionId,
        guardian: res.body.guardian
      });
      return;
    }

    if (!authSession?.authSessionId) return;
    const res = await api.verifyLoginOtp(method, authSession.authSessionId, otp.trim());
    setOtp('');
    if (!res.ok) {
      setTxStatus('failed');
      setErrorMessage(res.body?.error || 'Verification failed.');
      return;
    }

    setAuthSession(res.body);
    setTxStatus('success');
    if (res.body.step === 'select_account') {
      setStatusMessage('Verification code confirmed. Select the parent profile to continue.');
      return;
    }

    setStatusMessage('Parent ABHA identity verified.');
    onAuthenticated?.({
      authSessionId: res.body.authSessionId,
      guardian: {
        id: res.body.guardianId,
        kycVerified: true,
        abhaLinked: true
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
    setStatusMessage('Guardian identity verified.');
    onAuthenticated?.({
      authSessionId: res.body.authSessionId,
      guardian: {
        id: res.body.guardianId,
        kycVerified: true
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
        ? 'Needs attention'
        : authSession?.abhaNumber
          ? 'Active'
          : authSession
            ? 'Awaiting approval'
            : 'Ready';

  return (
    <section className="card">
      <div className="card-header">
        <div className="card-title-group">
          <h2>Parent Sign In &amp; Identity Verification</h2>
          <p className="card-description">
            Sign in or register a parent CHIP account with a mobile number and OTP, or verify an existing parent ABHA separately.
          </p>
        </div>
        <StatusBadge tone={badgeTone} label={badgeLabel} />
      </div>

      <div className="subtabs" role="tablist" aria-label="Verification method">
        <button
          type="button"
          className={`subtab ${method === 'chip_login' ? 'active' : ''}`}
          onClick={() => switchMethod('chip_login')}
        >
          Mobile Sign In
        </button>
        <button
          type="button"
          className={`subtab ${method === 'chip_register' ? 'active' : ''}`}
          onClick={() => switchMethod('chip_register')}
        >
          Register Parent Account
        </button>
        <button
          type="button"
          className={`subtab ${method === 'mobile' ? 'active' : ''}`}
          onClick={() => switchMethod('mobile')}
        >
          Existing ABHA (Mobile)
        </button>
        <button
          type="button"
          className={`subtab ${method === 'aadhaar' ? 'active' : ''}`}
          onClick={() => switchMethod('aadhaar')}
        >
          Existing ABHA (Aadhaar)
        </button>
      </div>

      <div className="stack">
        {errorMessage ? <AlertBanner tone="danger">{errorMessage}</AlertBanner> : null}
        {statusMessage ? <AlertBanner tone="success">{statusMessage}</AlertBanner> : null}

        {!authSession ? (
          <form onSubmit={handleSendOtp} className="stack" autoComplete="off">
            {method === 'chip_register' ? (
              <label className="field">
                <span className="field-label">
                  Parent / Guardian Full Name <span className="field-required">*</span>
                </span>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Full legal name"
                />
              </label>
            ) : null}
            <label className="field">
              <span className="field-label">
                {method === 'aadhaar' ? 'Aadhaar Number (12 digits)' : 'Registered Mobile Number (10 digits)'}
                <span className="field-required">*</span>
              </span>
              <input
                type={method === 'aadhaar' ? 'password' : 'tel'}
                autoComplete="off"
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
          <form onSubmit={handleVerifyOtp} className="stack" autoComplete="off">
            <label className="field">
              <span className="field-label">
                6-Digit Verification Code <span className="field-required">*</span>
              </span>
              <input
                type="password"
                autoComplete="one-time-code"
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
            <p className="muted">Multiple guardian profiles are linked to this mobile number. Select the guardian:</p>
            {(authSession.accounts || []).map((acc, idx) => (
              <div key={acc.ABHANumber || idx} className="entity-row">
                <div>
                  <strong>{acc.name || `Linked Guardian Account #${idx + 1}`}</strong>
                  <div className="muted">Verified Guardian Profile</div>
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
                <span className="kv-label">Verification Status</span>
                <span className="kv-val">
                  <StatusBadge tone="success" label="Active" />
                </span>
              </div>
              <div className="kv-item">
                <span className="kv-label">Guardian Profile</span>
                <span className="kv-val">Ready to link child patients</span>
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
