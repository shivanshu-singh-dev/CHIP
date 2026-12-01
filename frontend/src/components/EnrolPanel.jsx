import { useEffect, useState } from 'react';
import { AlertBanner, StatusBadge } from './ui/Primitives.jsx';

export default function EnrolPanel({ api, onEnrolled }) {
  const [consentInfo, setConsentInfo] = useState(null);
  const [consentAgreed, setConsentAgreed] = useState(false);
  const [operatorName, setOperatorName] = useState('');
  const [beneficiaryName, setBeneficiaryName] = useState('');
  const [aadhaarNumber, setAadhaarNumber] = useState('');
  const [mobile, setMobile] = useState('');
  const [otp, setOtp] = useState('');
  const [enrolmentState, setEnrolmentState] = useState(null);
  const [chosenAddress, setChosenAddress] = useState('');
  const [preferredUpdated, setPreferredUpdated] = useState(false);
  const [txStatus, setTxStatus] = useState('idle');
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    let active = true;
    api
      .getEnrolmentConsent()
      .then((res) => {
        if (active && res?.ok) {
          setConsentInfo(res.body);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [api]);

  useEffect(() => {
    if (cooldown <= 0) return undefined;
    const timer = setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  async function handleSendOtp(e) {
    e.preventDefault();
    setErrorMessage('');
    setStatusMessage('');

    if (!consentAgreed) {
      setTxStatus('failed');
      setErrorMessage('Please confirm the parent or guardian agrees to the ABHA identity terms before continuing.');
      return;
    }

    if (!/^\d{12}$/.test(aadhaarNumber.trim())) {
      setTxStatus('failed');
      setErrorMessage('Please enter a valid 12-digit Aadhaar number.');
      return;
    }

    setTxStatus('pending');
    const res = await api.requestEnrolAadhaarOtp({
      aadhaarNumber: aadhaarNumber.trim(),
      consentAccepted: true,
      consentCode: consentInfo?.consentCode || 'abha-enrollment',
      consentVersion: consentInfo?.consentVersion || '1.4',
      operatorName: operatorName.trim() || null,
      beneficiaryName: beneficiaryName.trim() || null
    });
    setAadhaarNumber('');

    if (!res.ok) {
      setTxStatus('failed');
      setErrorMessage(res.body?.error || 'Could not send Aadhaar verification code.');
      return;
    }

    setEnrolmentState(res.body);
    setCooldown(res.body?.aadhaarResendCooldownSeconds || 60);
    setTxStatus('success');
    setStatusMessage(res.body?.maskedMobileMessage || 'Verification code sent to Aadhaar-linked mobile.');
  }

  async function handleResendOtp() {
    if (!enrolmentState?.enrolmentId) return;
    setErrorMessage('');
    setTxStatus('pending');
    const res = await api.resendEnrolAadhaarOtp({ enrolmentId: enrolmentState.enrolmentId });
    if (!res.ok) {
      setTxStatus('failed');
      setErrorMessage(res.body?.error || 'Could not resend verification code.');
      return;
    }
    setEnrolmentState(res.body);
    setCooldown(res.body?.aadhaarResendCooldownSeconds || 60);
    setTxStatus('success');
    setStatusMessage(res.body?.maskedMobileMessage || 'Verification code resent.');
  }

  async function handleVerifyOtp(e) {
    e.preventDefault();
    if (!enrolmentState?.enrolmentId) return;
    setErrorMessage('');
    setStatusMessage('');
    setTxStatus('pending');

    const res = await api.verifyEnrolAadhaarOtp({
      enrolmentId: enrolmentState.enrolmentId,
      otp: otp.trim(),
      mobile: mobile.trim() || null
    });
    setOtp('');

    if (!res.ok) {
      setTxStatus('failed');
      setErrorMessage(res.body?.error || 'Verification code check failed.');
      return;
    }

    setEnrolmentState(res.body);
    setTxStatus('success');
    setStatusMessage(
      res.body?.isNew === false
        ? 'Existing parent or guardian ABHA identity linked.'
        : 'Parent or guardian ABHA identity registered.'
    );
    onEnrolled?.({
      enrolmentId: res.body.enrolmentId,
      guardian: res.body.guardian
    });
  }

  async function handleClaimAddress(e) {
    e.preventDefault();
    if (!enrolmentState?.enrolmentId || !chosenAddress.trim()) return;
    setErrorMessage('');
    setTxStatus('pending');
    const res = await api.claimPreferredAbhaAddress({
      enrolmentId: enrolmentState.enrolmentId,
      abhaAddress: chosenAddress.trim()
    });
    setChosenAddress('');
    if (!res.ok) {
      setTxStatus('failed');
      setErrorMessage(res.body?.error || 'Could not assign preferred ABHA address.');
      return;
    }
    setEnrolmentState(res.body);
    setPreferredUpdated(true);
    setTxStatus('success');
    setStatusMessage('Preferred ABHA health address saved cleanly.');
    onEnrolled?.({
      enrolmentId: res.body.enrolmentId,
      guardian: {
        ...(enrolmentState.guardian || {}),
        id: res.body.guardianId
      }
    });
  }

  const badgeTone =
    txStatus === 'failed'
      ? 'danger'
      : txStatus === 'pending'
        ? 'warning'
        : enrolmentState?.abhaNumber
          ? 'success'
          : 'neutral';
  const badgeLabel =
    txStatus === 'pending'
      ? 'Processing'
      : txStatus === 'failed'
        ? 'Needs attention'
        : enrolmentState?.abhaNumber
          ? 'Active'
          : enrolmentState
            ? 'Awaiting approval'
            : 'Ready';

  return (
    <section className="card">
      <div className="card-header">
        <div className="card-title-group">
          <h2>Register Parent or Guardian ABHA Identity</h2>
          <p className="card-description">
            Verify an adult parent or guardian with Aadhaar OTP to create or connect their own personal ABHA identity (never copied to child patients).
          </p>
        </div>
        <StatusBadge tone={badgeTone} label={badgeLabel} />
      </div>

      <div className="stack">
        {errorMessage ? <AlertBanner tone="danger">{errorMessage}</AlertBanner> : null}
        {statusMessage ? <AlertBanner tone="success">{statusMessage}</AlertBanner> : null}

        {!enrolmentState ? (
          <form onSubmit={handleSendOtp} className="stack" autoComplete="off">
            <div className="checkbox-card" style={{ flexDirection: 'column', cursor: 'default' }}>
              <strong>Identity Registration Consent Terms</strong>
              <div className="consent-scroll">
                {consentInfo?.termsAndConditions || 'Loading identity registration terms...'}
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={consentAgreed}
                  onChange={(e) => setConsentAgreed(e.target.checked)}
                />
                <span>The guardian has reviewed and agrees to the ABHA identity terms above</span>
              </label>
            </div>

            <div className="form-grid">
              <label className="field">
                <span className="field-label">
                  Aadhaar Number <span className="field-required">*</span>
                </span>
                <input
                  type="password"
                  autoComplete="off"
                  inputMode="numeric"
                  maxLength={12}
                  value={aadhaarNumber}
                  onChange={(e) => setAadhaarNumber(e.target.value)}
                  placeholder="12-digit Aadhaar number"
                />
                <span className="field-hint">Encrypted before transmission and never stored or displayed.</span>
              </label>

              <label className="field">
                <span className="field-label">Communication Mobile (Optional)</span>
                <input
                  type="tel"
                  maxLength={10}
                  value={mobile}
                  onChange={(e) => setMobile(e.target.value)}
                  placeholder="10-digit mobile number"
                />
              </label>

              <label className="field">
                <span className="field-label">Guardian Full Name (Optional)</span>
                <input
                  type="text"
                  value={beneficiaryName}
                  onChange={(e) => setBeneficiaryName(e.target.value)}
                  placeholder="Parent or guardian name"
                />
              </label>

              <label className="field">
                <span className="field-label">Intake Staff Name (Optional)</span>
                <input
                  type="text"
                  value={operatorName}
                  onChange={(e) => setOperatorName(e.target.value)}
                  placeholder="Clinic staff member"
                />
              </label>
            </div>

            <div className="button-row">
              <button type="submit" className="btn btn-primary" disabled={txStatus === 'pending'}>
                {txStatus === 'pending' ? 'Sending Verification Code...' : 'Send Aadhaar OTP'}
              </button>
            </div>
          </form>
        ) : !enrolmentState.abhaNumber ? (
          <form onSubmit={handleVerifyOtp} className="stack" autoComplete="off">
            <label className="field">
              <span className="field-label">
                6-Digit Verification Code (OTP) <span className="field-required">*</span>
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
                Verify &amp; Complete Registration
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={handleResendOtp}
                disabled={txStatus === 'pending' || cooldown > 0 || enrolmentState.aadhaarResendsRemaining === 0}
              >
                {cooldown > 0
                  ? `Resend Code (${cooldown}s)`
                  : `Resend Code (${enrolmentState.aadhaarResendsRemaining} left)`}
              </button>
            </div>
          </form>
        ) : (
          <div className="stack">
            <div className="kv-grid">
              <div className="kv-item">
                <span className="kv-label">Registration Status</span>
                <span className="kv-val">
                  <StatusBadge tone="success" label="Completed" />
                </span>
              </div>
              <div className="kv-item">
                <span className="kv-label">Personal Health Address</span>
                <span className="kv-val">
                  {preferredUpdated || enrolmentState.preferredAbhaAddress ? 'Assigned' : 'Optional'}
                </span>
              </div>
            </div>

            <form onSubmit={handleClaimAddress} className="button-row" autoComplete="off">
              <div className="field" style={{ flex: '1 1 260px' }}>
                <input
                  type="password"
                  autoComplete="off"
                  value={chosenAddress}
                  onChange={(e) => setChosenAddress(e.target.value)}
                  placeholder="Optional: enter preferred ABHA address"
                />
              </div>
              <button type="submit" className="btn btn-primary" disabled={txStatus === 'pending' || !chosenAddress.trim()}>
                Set Preferred Address
              </button>
            </form>
          </div>
        )}
      </div>
    </section>
  );
}
