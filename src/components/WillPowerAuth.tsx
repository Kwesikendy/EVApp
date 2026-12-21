import React, { useState } from 'react';
import {
  ArrowRight,
  BatteryCharging,
  Check,
  ChevronLeft,
  KeyRound,
  LockKeyhole,
  Mail,
  Phone,
  Plug,
  UserRound,
  CarFront,
  WalletCards,
} from 'lucide-react';
import {
  LegalAgreementModal,
  hasAcceptedLatestLegal,
  saveLegalAcceptance,
  type LegalTab,
} from './LegalAgreementModal';

interface WillPowerAuthProps {
  onVerified: (user: any) => void;
}

type AuthMode = 'login' | 'signup' | 'otp';
type ConnectorOption = 'GB/T' | 'CCS2' | 'Type2' | 'CHAdeMO';

const CONNECTOR_OPTIONS: { id: ConnectorOption; label: string }[] = [
  { id: 'GB/T', label: 'GB/T' },
  { id: 'CCS2', label: 'CCS2' },
  { id: 'Type2', label: 'Type 2' },
  { id: 'CHAdeMO', label: 'CHAdeMO' },
];

function normalizePhone(value: string) {
  const digits = value.replace(/\D/g, '');
  if (digits.startsWith('2330') && digits.length === 13) return '+233' + digits.slice(4);
  if (digits.startsWith('233')) return '+' + digits;
  if (digits.startsWith('0')) return '+233' + digits.slice(1);
  if (digits.length === 9) return '+233' + digits;
  return value.trim();
}

export const WillPowerAuth: React.FC<WillPowerAuthProps> = ({ onVerified }) => {
  const [mode, setMode] = useState<AuthMode>('login');
  const [phone, setPhone] = useState('');
  const [paymentPhone, setPaymentPhone] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [vehicleName, setVehicleName] = useState('');
  const [batteryCapacity, setBatteryCapacity] = useState('');
  const [connectorType, setConnectorType] = useState<ConnectorOption>('GB/T');
  const [vehiclePlate, setVehiclePlate] = useState('');
  const [payment, setPayment] = useState('momo');
  const [code, setCode] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [authFlow, setAuthFlow] = useState<'login' | 'signup'>('login');
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [loginLegalAccepted, setLoginLegalAccepted] = useState(() => hasAcceptedLatestLegal());
  const [legalModalOpen, setLegalModalOpen] = useState(false);
  const [legalModalTab, setLegalModalTab] = useState<LegalTab>('terms');
  const [pendingLoginAfterLegal, setPendingLoginAfterLegal] = useState(false);

  const normalizedPhone = normalizePhone(phone);

  const openLegalReader = (tab: LegalTab, forLoginProceed = false) => {
    setLegalModalTab(tab);
    setPendingLoginAfterLegal(forLoginProceed);
    setLegalModalOpen(true);
  };

  const requestOtp = async (legalJustAccepted = false) => {
    setError('');
    setNotice('');
    if (!normalizedPhone) {
      setError('Enter a Ghana mobile number to continue.');
      return;
    }
    const activeFlow: 'login' | 'signup' = mode === 'signup' ? 'signup' : mode === 'login' ? 'login' : authFlow;
    if (activeFlow === 'signup' && !fullName.trim()) {
      setError('Add your name so we can set up your driver profile.');
      return;
    }
    if (activeFlow === 'signup' && !acceptedTerms && !legalJustAccepted) {
      setError('Please read and accept the Terms & Conditions and Privacy Policy to create your account.');
      return;
    }
    // For existing users signing in: show the interactive Terms & Privacy popup before sending OTP until accepted
    if (activeFlow === 'login' && !loginLegalAccepted && !legalJustAccepted) {
      openLegalReader('terms', true);
      return;
    }
    if (activeFlow === 'signup') {
      saveLegalAcceptance();
      setLoginLegalAccepted(true);
    }
    setLoading(true);
    try {
      const response = await fetch('/api/auth/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phoneNumber: normalizedPhone, mode: activeFlow }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) {
        if (data.code === 'ACCOUNT_NOT_FOUND') {
          setMode('signup');
          setAuthFlow('signup');
          setNotice('No account found for this number yet. Create your profile below to continue.');
          return;
        }
        setError(data.error || data.message || 'Could not send verification SMS. Please retry.');
        return;
      }
      if (data.message) setNotice(data.message);
      setAuthFlow(activeFlow);
      setMode('otp');
    } catch {
      setError('Unable to reach the SMS gateway. Check your connection and try again.');
    } finally {
      setLoading(false);
    }
  };

  const verify = async (value = code) => {
    const submitted = value.trim();
    if (submitted.length !== 6) {
      setError('Enter the complete six-digit code.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const response = await fetch('/api/auth/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phoneNumber: normalizedPhone,
          code: submitted,
          mode: authFlow,
          metadata: fullName.trim()
            ? {
                displayName: fullName.trim(),
                email: email.trim(),
                paymentPhoneNumber: paymentPhone.trim() ? normalizePhone(paymentPhone) : normalizedPhone,
                vehicleName: vehicleName.trim() || undefined,
                batteryCapacityKwh:
                  batteryCapacity.trim() && Number.isFinite(parseFloat(batteryCapacity)) && parseFloat(batteryCapacity) > 0
                    ? parseFloat(batteryCapacity)
                    : undefined,
                connectorType,
                vehiclePlate: vehiclePlate.trim() || undefined,
                selectedGateway: payment,
              }
            : undefined,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok && data.success && data.user) {
        onVerified(data.user);
        return;
      }
      if (data.code === 'ACCOUNT_NOT_FOUND' || data.code === 'PROFILE_REQUIRED') {
        setMode('signup');
        setAuthFlow('signup');
        setCode('');
        setNotice(data.error || 'Please create your driver profile first.');
        return;
      }
      setError(data.error || 'That code was not accepted. Request a new code and try again.');
      setCode('');
    } catch {
      setError('We could not reach the identity service. Check your connection and try again.');
    } finally {
      setLoading(false);
    }
  };

  const setAuthMode = (next: AuthMode) => {
    setMode(next);
    setError('');
    setNotice('');
  };

  return (
    <main className="wp-auth">
      <section className="wp-auth-aside">
        <div className="wp-auth-brand">
          <img src="/willpower/WillPower_Logo_Reverse_V3.svg" alt="Wilpower" />
        </div>
        <div className="wp-auth-aside-copy">
          <span className="wp-kicker wp-kicker-lime">POWER EVERY JOURNEY</span>
          <h1>Make charging the easy part.</h1>
          <p>Find a point, understand your session and keep moving with confidence.</p>
        </div>
        <div className="wp-auth-aside-foot">
          <span className="wp-status-dot" />
          <span>Built for Ghanaian roads · Kumasi first</span>
        </div>
      </section>

      <section className="wp-auth-panel">
        <div className="wp-auth-mobile-brand">
          <img src="/willpower/WillPower_Logo_Reverse_V3.svg" alt="Wilpower" />
        </div>

        {mode !== 'otp' ? (
          <div className="wp-auth-form">
            <div className="wp-auth-heading">
              <span className="wp-kicker">{mode === 'signup' ? 'NEW DRIVER' : 'WELCOME BACK'}</span>
              <h2>{mode === 'signup' ? 'Start with what’s next.' : 'Power for what’s next.'}</h2>
              <p>
                {mode === 'signup'
                  ? 'Create your driver profile in less than a minute.'
                  : 'Sign in securely with your Ghana mobile number.'}
              </p>
            </div>

            <div className="wp-auth-switch" role="tablist" aria-label="Account access">
              <button className={mode === 'login' ? 'is-active' : ''} onClick={() => setAuthMode('login')} role="tab" aria-selected={mode === 'login'}>
                Sign in
              </button>
              <button className={mode === 'signup' ? 'is-active' : ''} onClick={() => setAuthMode('signup')} role="tab" aria-selected={mode === 'signup'}>
                Create profile
              </button>
            </div>

            {mode === 'signup' && (
              <>
                <label className="wp-field">
                  <span>Full name</span>
                  <span className="wp-input-wrap">
                    <UserRound size={17} aria-hidden="true" />
                    <input value={fullName} onChange={(event) => setFullName(event.target.value)} placeholder="Kofi Mensah" autoComplete="name" />
                  </span>
                </label>
                <label className="wp-field">
                  <span>Email for receipts <em>optional</em></span>
                  <span className="wp-input-wrap">
                    <Mail size={17} aria-hidden="true" />
                    <input value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" type="email" autoComplete="email" />
                  </span>
                </label>
              </>
            )}

            <label className="wp-field">
              <span>Ghana mobile number</span>
              <span className="wp-input-wrap">
                <span className="wp-country">GH <small>+233</small></span>
                <Phone size={17} aria-hidden="true" />
                <input value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="024 890 1204" type="tel" autoComplete="tel" />
              </span>
            </label>

            {mode === 'signup' && (
              <>
                <label className="wp-field">
                  <span>Payment Mobile Money number <em>optional</em></span>
                  <span className="wp-input-wrap">
                    <span className="wp-country">GH <small>+233</small></span>
                    <WalletCards size={17} aria-hidden="true" />
                    <input
                      value={paymentPhone}
                      onChange={(event) => setPaymentPhone(event.target.value)}
                      placeholder="Same as mobile number if left blank"
                      type="tel"
                      autoComplete="tel"
                    />
                  </span>
                </label>
                <div className="wp-field">
                  <span>Your vehicle</span>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <span className="wp-input-wrap">
                      <CarFront size={17} aria-hidden="true" />
                      <input
                        value={vehicleName}
                        onChange={(event) => setVehicleName(event.target.value)}
                        placeholder="Car name & model (e.g. BYD Atto 3)"
                      />
                    </span>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                      <span className="wp-input-wrap">
                        <BatteryCharging size={17} aria-hidden="true" />
                        <input
                          value={batteryCapacity}
                          onChange={(event) => setBatteryCapacity(event.target.value)}
                          placeholder="Battery kWh (e.g. 60.5)"
                          type="number"
                          inputMode="decimal"
                          min="1"
                          step="0.1"
                        />
                      </span>
                      <span className="wp-input-wrap">
                        <input
                          value={vehiclePlate}
                          onChange={(event) => setVehiclePlate(event.target.value)}
                          placeholder="Plate (optional)"
                        />
                      </span>
                    </div>
                  </div>
                </div>
                <div className="wp-field">
                  <span>Charger connector type</span>
                  <div className="wp-payment-grid">
                    {CONNECTOR_OPTIONS.map((item) => (
                      <button
                        type="button"
                        key={item.id}
                        className={connectorType === item.id ? 'wp-payment is-selected' : 'wp-payment'}
                        onClick={() => setConnectorType(item.id)}
                      >
                        <Plug size={15} aria-hidden="true" />
                        <span>{item.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
                <div className="wp-field">
                  <span>Preferred payment</span>
                  <div className="wp-payment-grid">
                    {[
                      { id: 'momo', label: 'MTN MoMo' },
                      { id: 'telecel', label: 'Telecel Cash' },
                      { id: 'card', label: 'Mastercard' },
                    ].map((item) => (
                      <button key={item.id} className={payment === item.id ? 'wp-payment is-selected' : 'wp-payment'} onClick={() => setPayment(item.id)}>
                        <WalletCards size={16} aria-hidden="true" />
                        <span>{item.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}

            {mode === 'signup' ? (
              <div className="wp-legal-signup-box">
                <label className="wp-legal-consent">
                  <input
                    type="checkbox"
                    checked={acceptedTerms}
                    onChange={(e) => setAcceptedTerms(e.target.checked)}
                    required
                  />
                  <span>
                    I have read and accept the Wilpower{' '}
                    <button
                      type="button"
                      className="wp-legal-inline-btn"
                      onClick={(e) => {
                        e.preventDefault();
                        openLegalReader('terms', false);
                      }}
                    >
                      Terms &amp; Conditions
                    </button>{' '}
                    and{' '}
                    <button
                      type="button"
                      className="wp-legal-inline-btn"
                      onClick={(e) => {
                        e.preventDefault();
                        openLegalReader('privacy', false);
                      }}
                    >
                      Privacy Policy
                    </button>{' '}
                    <em>(Required)</em>.
                  </span>
                </label>
              </div>
            ) : (
              <div className="wp-legal-login-banner">
                <span>
                  {loginLegalAccepted
                    ? 'You have accepted the Wilpower '
                    : 'Before signing in, please review and accept the Wilpower '}
                  <button type="button" className="wp-legal-inline-btn" onClick={() => openLegalReader('terms', false)}>
                    Terms &amp; Conditions
                  </button>{' '}
                  and{' '}
                  <button type="button" className="wp-legal-inline-btn" onClick={() => openLegalReader('privacy', false)}>
                    Privacy Policy
                  </button>
                  .
                </span>
              </div>
            )}

            {error && <div className="wp-alert wp-alert-error" role="alert">{error}</div>}
            {notice && <div className="wp-alert wp-alert-note" role="status">{notice}</div>}

            <button className="wp-primary-button wp-primary-wide" onClick={() => requestOtp()} disabled={loading}>
              {loading ? <span className="wp-spinner" /> : <LockKeyhole size={17} aria-hidden="true" />}
              <span>{mode === 'signup' ? 'Create profile' : 'Continue securely'}</span>
              {!loading && <ArrowRight size={17} aria-hidden="true" />}
            </button>
          </div>
        ) : (
          <div className="wp-auth-form wp-otp-form">
            <button className="wp-back-button" onClick={() => setAuthMode('login')}><ChevronLeft size={16} aria-hidden="true" /> Change number</button>
            <div className="wp-auth-heading">
              <span className="wp-kicker">SECURE ACCESS</span>
              <div className="wp-otp-icon"><KeyRound size={22} aria-hidden="true" /></div>
              <h2>Check your messages.</h2>
              <p>Enter the six-digit code sent to <strong>{normalizedPhone}</strong>.</p>
            </div>
            <label className="wp-field">
              <span>Verification code</span>
              <input
                className="wp-otp-input"
                value={code}
                onChange={(event) => {
                  const next = event.target.value.replace(/\D/g, '').slice(0, 6);
                  setCode(next);
                  if (next.length === 6) void verify(next);
                }}
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="000000"
                autoFocus
              />
            </label>
            {error && <div className="wp-alert wp-alert-error" role="alert">{error}</div>}
            {notice && <div className="wp-alert wp-alert-note" role="status">{notice}</div>}
            <button className="wp-primary-button wp-primary-wide" onClick={() => void verify()} disabled={loading || code.length !== 6}>
              {loading ? <span className="wp-spinner" /> : <Check size={17} aria-hidden="true" />}
              <span>Verify and enter</span>
              {!loading && <ArrowRight size={17} aria-hidden="true" />}
            </button>
            <button className="wp-guest-button" onClick={() => setAuthMode('login')}>Use a different number</button>
          </div>
        )}
      </section>

      <LegalAgreementModal
        open={legalModalOpen}
        initialTab={legalModalTab}
        contextLabel={
          pendingLoginAfterLegal
            ? 'Welcome back! Before signing in to your Wilpower account, please review and accept our updated Terms & Conditions and Privacy Policy.'
            : 'Please peruse the Wilpower Terms & Conditions and Privacy Policy below before accepting.'
        }
        acceptLabel={pendingLoginAfterLegal ? 'I Accept & Continue to Sign In' : 'I Have Read & Accept'}
        onClose={() => {
          setLegalModalOpen(false);
          setPendingLoginAfterLegal(false);
        }}
        onAccept={() => {
          setAcceptedTerms(true);
          setLoginLegalAccepted(true);
          setLegalModalOpen(false);
          if (pendingLoginAfterLegal) {
            setPendingLoginAfterLegal(false);
            void requestOtp(true);
          }
        }}
      />
    </main>
  );
};
