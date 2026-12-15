import { useState, useEffect } from 'react';
import { signup, verifyOtp, setPassword as setPasswordApi, login, resendOtp, forgotPassword, resetPassword } from '../api';

export function SignupEmail({ onSuccess, onLoginClick }: { onSuccess: () => void, onLoginClick: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      await signup(email, password);
      onSuccess();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-container fade-in">
      <div className="auth-card">
        <div className="screen-heading">
          <h1>Create an account</h1>
          <p>Save your profile and recipes across devices.</p>
        </div>
        {error && <div className="error-message">{error}</div>}
        <div className="alert-box" style={{ background: 'rgba(255,165,0,0.1)', color: '#d97706', padding: '12px', borderRadius: '8px', fontSize: '0.9rem', marginTop: '16px' }}>
          <strong> Under Construction:</strong> Email verification (OTP) is currently being built. For now, you can sign up directly with a password!
        </div>
        <form onSubmit={handleSubmit} className="form-stack" style={{ marginTop: 24 }}>
          <div className="field">
            <label htmlFor="signup-email">Email address</label>
            <input 
              id="signup-email"
              type="email" 
              value={email} 
              onChange={e => setEmail(e.target.value)} 
              placeholder="you@example.com" 
              className="text-input"
              required 
            />
          </div>
          <div className="field">
            <label htmlFor="signup-password">Password</label>
            <input 
              id="signup-password"
              type="password" 
              value={password} 
              onChange={e => setPassword(e.target.value)} 
              placeholder="••••••••" 
              className="text-input"
              minLength={8}
              required 
            />
          </div>
          <button type="submit" className="primary-button full-button" style={{ marginTop: 8 }} disabled={loading}>
            {loading ? 'Sending...' : 'Continue'}
          </button>
        </form>
        <p className="auth-footer">
          Already have an account? <button type="button" onClick={onLoginClick} className="text-link">Log in</button>
        </p>
      </div>
    </div>
  );
}

export function VerifyOtp({ email, onNext }: { email: string, onNext: (setupToken: string) => void }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [cooldown, setCooldown] = useState(60);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setInterval(() => setCooldown(c => c - 1), 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await verifyOtp(email, code);
      onNext(res.setupToken);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleResend = async () => {
    setLoading(true);
    setError('');
    try {
      await resendOtp(email);
      setCooldown(60);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-container fade-in">
      <div className="auth-card">
        <div className="screen-heading">
          <h1>Check your email</h1>
          <p>We sent a 6-digit code to <strong>{email}</strong>.</p>
        </div>
        {error && <div className="error-message">{error}</div>}
        <form onSubmit={handleSubmit} className="form-stack" style={{ marginTop: 24 }}>
          <div className="field">
            <label htmlFor="verify-code">Verification Code</label>
            <input 
              id="verify-code"
              type="text" 
              value={code} 
              onChange={e => setCode(e.target.value)} 
              placeholder="000000" 
              className="text-input"
              style={{ textAlign: 'center', letterSpacing: '0.25em', fontSize: '1.25rem' }}
              maxLength={6}
              required 
            />
          </div>
          <button type="submit" className="primary-button full-button" disabled={loading}>
            {loading ? 'Verifying...' : 'Verify Code'}
          </button>
        </form>
        <p className="auth-footer">
          Didn't get it? {cooldown > 0 ? <span style={{ color: 'var(--text-muted)' }}>Wait {cooldown}s</span> : <button type="button" onClick={handleResend} className="text-link" disabled={loading}>Resend</button>}
        </p>
      </div>
    </div>
  );
}

export function SetPassword({ email, setupToken, onSuccess }: { email: string, setupToken: string, onSuccess: () => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      await setPasswordApi(email, setupToken, password);
      onSuccess();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-container fade-in">
      <div className="auth-card">
        <div className="screen-heading">
          <h1>Set a password</h1>
          <p>Choose a secure password to finalize your account.</p>
        </div>
        {error && <div className="error-message">{error}</div>}
        <form onSubmit={handleSubmit} className="form-stack" style={{ marginTop: 24 }}>
          <div className="field">
            <label htmlFor="set-password-input">Password (min 8 characters)</label>
            <input 
              id="set-password-input"
              type="password" 
              value={password} 
              onChange={e => setPassword(e.target.value)} 
              placeholder="••••••••" 
              className="text-input"
              minLength={8}
              required 
            />
          </div>
          <button type="submit" className="primary-button full-button" disabled={loading}>
            {loading ? 'Saving...' : 'Set Password'}
          </button>
        </form>
      </div>
    </div>
  );
}

export function Login({ onSuccess, onSignupClick, onForgotClick }: { onSuccess: () => void, onSignupClick: () => void, onForgotClick?: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPasswordState] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      await login(email, password);
      onSuccess();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-container fade-in">
      <div className="auth-card">
        <div className="screen-heading">
          <h1>Welcome back</h1>
          <p>Log in to access your profile and saved recipes.</p>
        </div>
        {error && <div className="error-message">{error}</div>}
        <form onSubmit={handleSubmit} className="form-stack" style={{ marginTop: 24 }}>
          <div className="field">
            <label htmlFor="login-email">Email address</label>
            <input 
              id="login-email"
              type="email" 
              value={email} 
              onChange={e => setEmail(e.target.value)} 
              placeholder="you@example.com" 
              className="text-input"
              required 
            />
          </div>
          <div className="field">
            <label htmlFor="login-password">Password</label>
            <input 
              id="login-password"
              type="password" 
              value={password} 
              onChange={e => setPasswordState(e.target.value)} 
              placeholder="••••••••" 
              className="text-input"
              required 
            />
          </div>
          <button type="submit" className="primary-button full-button" style={{ marginTop: 8 }} disabled={loading}>
            {loading ? 'Logging in...' : 'Log in'}
          </button>
        </form>
        {onForgotClick && (
          <p className="auth-footer" style={{ marginBottom: 4 }}>
            <button type="button" onClick={onForgotClick} className="text-link">Forgot password?</button>
          </p>
        )}
        <p className="auth-footer">
          Don't have an account? <button type="button" onClick={onSignupClick} className="text-link">Sign up</button>
        </p>
      </div>
    </div>
  );
}

export function ForgotPassword({ onBackToLogin }: { onBackToLogin: () => void }) {
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    setMessage('');
    try {
      const res = await forgotPassword(email);
      setMessage(res.message);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-container fade-in">
      <div className="auth-card">
        <div className="screen-heading">
          <h1>Reset your password</h1>
          <p>Enter your email to receive a single-use reset link.</p>
        </div>
        {error && <div className="error-message">{error}</div>}
        {message && <div className="alert-box" style={{ background: 'rgba(16,185,129,0.12)', color: '#065f46', padding: '12px', borderRadius: '8px', marginTop: '16px' }}>{message}</div>}
        <form onSubmit={handleSubmit} className="form-stack" style={{ marginTop: 24 }}>
          <div className="field">
            <label htmlFor="forgot-email">Email address</label>
            <input
              id="forgot-email"
              type="email"
              value={email}
              onChange={e => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="text-input"
              required
            />
          </div>
          <button type="submit" className="primary-button full-button" style={{ marginTop: 8 }} disabled={loading}>
            {loading ? 'Sending...' : 'Send reset link'}
          </button>
        </form>
        <p className="auth-footer">
          Remembered it? <button type="button" onClick={onBackToLogin} className="text-link">Back to log in</button>
        </p>
      </div>
    </div>
  );
}

export function ResetPassword({ token, onSuccess, onBackToLogin }: { token: string, onSuccess: () => void, onBackToLogin: () => void }) {
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await resetPassword(token, password);
      setMessage(res.message);
      setTimeout(onSuccess, 1200);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-container fade-in">
      <div className="auth-card">
        <div className="screen-heading">
          <h1>Choose a new password</h1>
          <p>Use at least 8 characters with letters and numbers.</p>
        </div>
        {error && <div className="error-message">{error}</div>}
        {message && <div className="alert-box" style={{ background: 'rgba(16,185,129,0.12)', color: '#065f46', padding: '12px', borderRadius: '8px', marginTop: '16px' }}>{message}</div>}
        <form onSubmit={handleSubmit} className="form-stack" style={{ marginTop: 24 }}>
          <div className="field">
            <label htmlFor="reset-password-input">New password</label>
            <input
              id="reset-password-input"
              type="password"
              value={password}
              onChange={e => setPassword(e.target.value)}
              placeholder="••••••••"
              className="text-input"
              minLength={8}
              required
            />
          </div>
          <button type="submit" className="primary-button full-button" style={{ marginTop: 8 }} disabled={loading || !token}>
            {loading ? 'Updating...' : 'Update password'}
          </button>
        </form>
        <p className="auth-footer">
          <button type="button" onClick={onBackToLogin} className="text-link">Back to log in</button>
        </p>
      </div>
    </div>
  );
}
