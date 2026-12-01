import { useEffect, useState } from 'react';
import { Icon } from './ui/Icon.jsx';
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
  const [suggestions, setSuggestions] = useState([]);
  const [chosenAddress, setChosenAddress] = useState('');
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

    if (!res.ok) {
      setTxStatus('failed');
      setErrorMessage(res.body?.error || 'Verification code check failed.');
      return;
    }

    setEnrolmentState(res.body);
    setTxStatus('success');
    setStatusMessage(
      res.body?.isNew === false
        ? `${res.body.message || 'Existing ABHA identity linked.'}`
        : res.body?.message || 'Parent / Guardian ABHA identity registered.'
    );
    onEnrolled?.({
      enrolmentId: res.body.enrolmentId,
      guardian: res.body.guardian
    });
  }

  async function handleLoadSuggestions() {
    if (!enrolmentState?.enrolmentId) return;
    setErrorMessage('');
    setTxStatus('pending');
    const res = await api.getAbhaAddressSuggestions(enrolmentState.enrolmentId);
    if (!res.ok) {
      setTxStatus('failed');
      setErrorMessage(res.body?.error || 'Could not load suggested ABHA addresses.');
      return;
    }
    setSuggestions(res.body?.abhaAddressList || []);
    setTxStatus('success');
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
    if (!res.ok) {
      setTxStatus('failed');
      setErrorMessage(res.body?.error || 'Could not assign preferred ABHA address.');
      return;
    }
    setEnrolmentState(res.body);
    setTxStatus('success');
    setStatusMessage(`Preferred ABHA Address set to ${res.body.preferredAbhaAddress}`);
    onEnrolled?.({
      enrolmentId: res.body.enrolmentId,
      guardian: {
        ...(enrolmentState.guardian || {}),
        id: res.body.guardianId,
        abhaNumber: res.body.healthIdNumber,
        preferredAbhaAddress: res.body.preferredAbhaAddress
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
        ? 'Needs Attention'
        : enrolmentState?.abhaNumber
          ? 'Identity Registered'
          : enrolmentState
            ? 'Verification Pending'
            : 'Ready';

  return (
    <section className="card">
      <div className="card-header">
        <div className="card-title-group">
          <h2>Register Parent or Guardian ABHA Identity</h2>
          <p className="card-description">
            Verify a guardian with Aadhaar OTP to establish a trusted identity anchor for linked child records.
          </p>
        </div>
        <StatusBadge tone={badgeTone} label={badgeLabel} />
      </div>

      <div className="stack">
        {errorMessage ? <AlertBanner tone="danger">{errorMessage}</AlertBanner> : null}
        {statusMessage ? <AlertBanner tone="success">{statusMessage}</AlertBanner> : null}

        {!enrolmentState ? (
          <form onSubmit={handleSendOtp} className="stack">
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
                  inputMode="numeric"
                  maxLength={12}
                  value={aadhaarNumber}
                  onChange={(e) => setAadhaarNumber(e.target.value)}
                  placeholder="12-digit Aadhaar number"
                />
                <span className="field-hint">Encrypted before transmission and never saved in CHIP.</span>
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
          <form onSubmit={handleVerifyOtp} className="stack">
            <label className="field">
              <span className="field-label">
                6-Digit Verification Code (OTP) <span className="field-required">*</span>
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
                <span className="kv-label">ABHA Number</span>
                <span className="kv-val">{enrolmentState.abhaNumber}</span>
              </div>
              <div className="kv-item">
                <span className="kv-label">Preferred ABHA Address</span>
                <span className="kv-val">
                  {enrolmentState.preferredAbhaAddress || 'Not yet chosen'}
                </span>
              </div>
            </div>

            <div className="button-row">
              <button type="button" className="btn btn-secondary" onClick={handleLoadSuggestions}>
                <Icon name="refresh" size={15} />
                <span>Load Address Suggestions</span>
              </button>
            </div>

            {suggestions.length > 0 ? (
              <div className="chip-list">
                {suggestions.map((s) => (
                  <button
                    key={s}
                    type="button"
                    className="chip-btn"
                    onClick={() => setChosenAddress(s)}
                  >
                    {s}
                  </button>
                ))}
              </div>
            ) : null}

            <form onSubmit={handleClaimAddress} className="button-row">
              <div className="field" style={{ flex: '1 1 260px' }}>
                <input
                  type="text"
                  value={chosenAddress}
                  onChange={(e) => setChosenAddress(e.target.value)}
                  placeholder="Choose preferred ABHA address (e.g. name.1992@sbx)"
                />
              </div>
              <button type="submit" className="btn btn-primary" disabled={txStatus === 'pending'}>
                Set Preferred Address
              </button>
            </form>
          </div>
        )}
      </div>
    </section>
  );
}
