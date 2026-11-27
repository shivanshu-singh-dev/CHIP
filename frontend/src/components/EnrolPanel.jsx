import { useEffect, useState } from 'react';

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
    api.getEnrolmentConsent().then((res) => {
      if (active && res?.ok) {
        setConsentInfo(res.body);
      }
    }).catch(() => {});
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
      setErrorMessage('Please agree to the ABHA enrolment consent terms before proceeding.');
      return;
    }

    if (!/^\d{12}$/.test(aadhaarNumber.trim())) {
      setTxStatus('failed');
      setErrorMessage('Aadhaar Number is not valid');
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
      setErrorMessage(res.body?.error || 'Failed to request Aadhaar OTP.');
      return;
    }

    setEnrolmentState(res.body);
    setCooldown(res.body?.aadhaarResendCooldownSeconds || 60);
    setTxStatus('success');
    setStatusMessage(res.body?.maskedMobileMessage || 'OTP sent to Aadhaar-linked mobile.');
  }

  async function handleResendOtp() {
    if (!enrolmentState?.enrolmentId) return;
    setErrorMessage('');
    setTxStatus('pending');
    const res = await api.resendEnrolAadhaarOtp({ enrolmentId: enrolmentState.enrolmentId });
    if (!res.ok) {
      setTxStatus('failed');
      setErrorMessage(res.body?.error || 'Failed to resend OTP.');
      return;
    }
    setEnrolmentState(res.body);
    setCooldown(res.body?.aadhaarResendCooldownSeconds || 60);
    setTxStatus('success');
    setStatusMessage(res.body?.maskedMobileMessage || 'OTP resent.');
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
      setErrorMessage(res.body?.error || 'OTP verification failed.');
      return;
    }

    setEnrolmentState(res.body);
    setTxStatus('success');
    setStatusMessage(
      res.body?.isNew === false
        ? `${res.body.message} (existing ABHA linked)`
        : res.body?.message || 'ABHA created successfully.'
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
      setErrorMessage(res.body?.error || 'Could not load ABHA address suggestions.');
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
      setErrorMessage(res.body?.error || 'Could not assign ABHA address.');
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

  return (
    <section className="card">
      <div className="card-header">
        <h2>Parent / Guardian ABHA Enrolment (Aadhaar OTP)</h2>
        <span className={`badge badge-${txStatus === 'idle' ? 'pending' : txStatus}`}>
          {txStatus}
        </span>
      </div>

      {consentInfo && !consentInfo.facilityConsentFinalized ? (
        <p className="notice">{consentInfo.pendingNotice}</p>
      ) : null}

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

      {!enrolmentState ? (
        <form onSubmit={handleSendOtp} className="stack">
          <div className="consent-box">
            <strong>
              ABHA Enrolment Terms ({consentInfo?.consentCode || 'abha-enrollment'} v
              {consentInfo?.consentVersion || '1.4'})
            </strong>
            <p className="consent-text">{consentInfo?.termsAndConditions || 'Loading consent...'}</p>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={consentAgreed}
                onChange={(e) => setConsentAgreed(e.target.checked)}
              />
              <span>I agree to the ABHA enrolment terms and conditions above</span>
            </label>
          </div>

          <div className="form-grid">
            <label>
              Aadhaar Number (12 digits)
              <input
                type="password"
                inputMode="numeric"
                maxLength={12}
                value={aadhaarNumber}
                onChange={(e) => setAadhaarNumber(e.target.value)}
                placeholder="12-digit sandbox Aadhaar"
              />
            </label>
            <label>
              Communication Mobile (optional, 10 digits)
              <input
                type="tel"
                maxLength={10}
                value={mobile}
                onChange={(e) => setMobile(e.target.value)}
                placeholder="10-digit mobile"
              />
            </label>
            <label>
              Operator Name (optional)
              <input
                type="text"
                value={operatorName}
                onChange={(e) => setOperatorName(e.target.value)}
              />
            </label>
            <label>
              Guardian Name (optional)
              <input
                type="text"
                value={beneficiaryName}
                onChange={(e) => setBeneficiaryName(e.target.value)}
              />
            </label>
          </div>

          <button type="submit" disabled={txStatus === 'pending'}>
            Send Aadhaar OTP
          </button>
        </form>
      ) : !enrolmentState.abhaNumber ? (
        <form onSubmit={handleVerifyOtp} className="stack">
          <p className="meta">
            Transaction ID: <code>{enrolmentState.abdmTxnId}</code>
          </p>
          <label>
            Enter 6-digit Aadhaar OTP
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              value={otp}
              onChange={(e) => setOtp(e.target.value)}
              placeholder="6-digit OTP"
            />
          </label>
          <div className="button-row">
            <button type="submit" disabled={txStatus === 'pending' || otp.trim().length !== 6}>
              Verify OTP &amp; Enrol
            </button>
            <button
              type="button"
              className="secondary"
              onClick={handleResendOtp}
              disabled={txStatus === 'pending' || cooldown > 0 || enrolmentState.aadhaarResendsRemaining === 0}
            >
              {cooldown > 0
                ? `Resend OTP (${cooldown}s)`
                : `Resend OTP (${enrolmentState.aadhaarResendsRemaining} left)`}
            </button>
          </div>
        </form>
      ) : (
        <div className="stack">
          <p>
            <strong>ABHA Number:</strong> {enrolmentState.abhaNumber}
          </p>
          <p>
            <strong>Preferred ABHA Address:</strong>{' '}
            {enrolmentState.preferredAbhaAddress || 'Default assigned'}
          </p>
          <div className="button-row">
            <button type="button" className="secondary" onClick={handleLoadSuggestions}>
              Fetch ABHA Address Suggestions
            </button>
          </div>
          {suggestions.length > 0 ? (
            <div className="chip-list">
              {suggestions.map((s) => (
                <button
                  key={s}
                  type="button"
                  className="chip"
                  onClick={() => setChosenAddress(s)}
                >
                  {s}
                </button>
              ))}
            </div>
          ) : null}
          <form onSubmit={handleClaimAddress} className="button-row">
            <input
              type="text"
              value={chosenAddress}
              onChange={(e) => setChosenAddress(e.target.value)}
              placeholder="8-18 chars (e.g. name.1992@sbx)"
            />
            <button type="submit" disabled={txStatus === 'pending'}>
              Claim Preferred Address
            </button>
          </form>
        </div>
      )}
    </section>
  );
}
