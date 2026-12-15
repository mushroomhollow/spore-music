import { useState, useEffect, useCallback } from 'react';
import { checkAuth, login, checkCode, registerFromCode, setPasswordFromCode, setDeviceToken, clearDeviceToken, getDeviceToken, getSetupStatus, completeSetup } from './api';
import LoginForm from './LoginForm';
import CodePrompt from './CodePrompt';
import { Music, AlertTriangle, Shield, KeyRound, Lock, UserPlus } from 'lucide-react';

const STEPS = {
  LOADING: 'loading',
  SETUP: 'setup',
  AUTO_LOGIN: 'auto_login',
  LOGIN: 'login',
  CODE: 'code',
  REGISTER: 'register',
  SET_PASSWORD: 'set_password',
  BLACKLISTED: 'blacklisted',
};

export default function AuthGate({ children }) {
  const [step, setStep] = useState(STEPS.LOADING);
  const [user, setUser] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [statusInfo, setStatusInfo] = useState({});

  // Code form state
  const [code, setCode] = useState('');
  const [codeRemaining, setCodeRemaining] = useState(3);
  const [regToken, setRegToken] = useState(null);

  // Registration form state
  const [regUser, setRegUser] = useState('');
  const [regPass, setRegPass] = useState('');
  const [regDisplay, setRegDisplay] = useState('');

  // Set-password form state (existing user via code)
  const [setPass, setSetPass] = useState('');
  const [setPassConfirm, setSetPassConfirm] = useState('');
  const [targetUsername, setTargetUsername] = useState('');

  // Login form state
  const [loginUser, setLoginUser] = useState('');
  const [loginPass, setLoginPass] = useState('');

  // First-run setup state (only reachable while no account exists)
  const [setupToken, setSetupToken] = useState('');
  const [setupUser, setSetupUser] = useState('');
  const [setupDisplay, setSetupDisplay] = useState('');
  const [setupPass, setSetupPass] = useState('');
  const [setupPassConfirm, setSetupPassConfirm] = useState('');

  // ─── Initial auth check ─────────────────────────────────
  // A fresh install has no account at all, so it is asked about first — and only
  // when this browser has never signed in here (a stored device token means it
  // has, and the normal gate is the right answer then).
  useEffect(() => {
    let cancelled = false;

    (async () => {
      if (getDeviceToken()) return false;
      try {
        const setup = await getSetupStatus();
        if (!cancelled && setup.needsSetup) {
          setStep(STEPS.SETUP);
          return true;
        }
      } catch {
        /* fall through: the normal gate reports the real problem */
      }
      return false;
    })().then(wentToSetup => {
      if (wentToSetup || cancelled) return;
      checkAuth()
      .then(data => {
        if (data.status === 'auto_login' && data.user) {
          // Tier-2 re-auth rotates the device token — store the fresh one
          if (data.device_token) setDeviceToken(data.device_token);
          setUser(data.user);
          setStep(STEPS.AUTO_LOGIN);
          return;
        }
        if (data.status === 'login_required') {
          setStatusInfo(data);
          setStep(STEPS.LOGIN);
          return;
        }
        if (data.status === 'code_required') {
          setStep(STEPS.CODE);
          return;
        }
        // Fallback — show code
        setStep(STEPS.CODE);
      })
      .catch(err => {
        if (err.response?.status === 403) {
          setStep(STEPS.BLACKLISTED);
        } else {
          setStep(STEPS.CODE);
        }
      });
    });

    return () => { cancelled = true; };
  }, []);

  // ─── Handle login submission ────────────────────────────
  const handleLogin = useCallback(async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const result = await login(loginUser, loginPass);
      if (result.device_token) setDeviceToken(result.device_token);
      setUser(result.user);
      setStep(STEPS.AUTO_LOGIN);
    } catch (err) {
      setError(err.response?.data?.error || 'Login failed');
    } finally {
      setLoading(false);
    }
  }, [loginUser, loginPass]);

  // ─── Handle code submission ─────────────────────────────
  const handleCode = useCallback(async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const result = await checkCode(code);
      if (result.success && result.reg_token) {
        if (result.type === 'set_password') {
          setRegToken(result.reg_token);
          setTargetUsername(result.target_username || '');
          setStep(STEPS.SET_PASSWORD);
        } else {
          setRegToken(result.reg_token);
          setStep(STEPS.LOGIN);
        }
      }
    } catch (err) {
      if (err.response?.status === 403) {
        setStep(STEPS.BLACKLISTED);
        return;
      }
      const msg = err.response?.data?.error || 'Invalid code';
      setError(msg);
      if (err.response?.data?.remaining !== undefined) {
        setCodeRemaining(err.response.data.remaining);
      } else {
        setCodeRemaining(prev => Math.max(0, prev - 1));
      }
    } finally {
      setLoading(false);
    }
  }, [code]);

  // ─── Handle registration ────────────────────────────────
  const handleRegister = useCallback(async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const result = await registerFromCode(regToken, regUser, regPass, regDisplay);
      if (result.device_token) setDeviceToken(result.device_token);
      setUser(result.user);
      setStep(STEPS.AUTO_LOGIN);
    } catch (err) {
      setError(err.response?.data?.error || 'Registration failed');
    } finally {
      setLoading(false);
    }
  }, [regToken, regUser, regPass, regDisplay]);

  // ─── Handle set-password (existing user) ────────────────
  const handleSetPassword = useCallback(async (e) => {
    e.preventDefault();
    setError('');

    if (!setPass || !setPassConfirm) {
      setError('All fields are required.');
      return;
    }
    if (setPass.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    if (setPass !== setPassConfirm) {
      setError('Passwords do not match.');
      return;
    }

    setLoading(true);
    try {
      await setPasswordFromCode(regToken, setPass);
      setRegToken(null);
      setSetPass('');
      setSetPassConfirm('');
      setTargetUsername('');
      setStep(STEPS.LOGIN);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to set password');
    } finally {
      setLoading(false);
    }
  }, [regToken, setPass, setPassConfirm]);

  // ─── Handle first-run setup ─────────────────────────────
  const handleSetup = useCallback(async (e) => {
    e.preventDefault();
    setError('');
    if (setupPass.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (setupPass !== setupPassConfirm) {
      setError('Passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      const result = await completeSetup({
        token: setupToken,
        username: setupUser,
        password: setupPass,
        displayName: setupDisplay,
      });
      if (result.device_token) setDeviceToken(result.device_token);
      setUser(result.user);
      setStep(STEPS.AUTO_LOGIN);
    } catch (err) {
      setError(err.response?.data?.error || 'Setup failed');
    } finally {
      setLoading(false);
    }
  }, [setupToken, setupUser, setupDisplay, setupPass, setupPassConfirm]);

  // ─── Loading ────────────────────────────────────────────
  if (step === STEPS.LOADING) {
    return (
      <div className="min-h-screen bg-light flex items-center justify-center">
        <div className="text-center">
          <Music size={48} className="text-dark mx-auto mb-3 animate-pulse" />
          <div className="text-dark text-lg font-semibold animate-pulse">
            Spore-Music
          </div>
        </div>
      </div>
    );
  }

  // ─── Authenticated — render children ────────────────────
  if (step === STEPS.AUTO_LOGIN && user) {
    return children({
      user,
      onLogout: () => {
        clearDeviceToken();
        setUser(null);
        setStep(STEPS.LOGIN);
        setError('');
      },
    });
  }

  // ─── Blacklisted ────────────────────────────────────────
  if (step === STEPS.BLACKLISTED) {
    return (
      <AuthLayout>
        <div className="text-center">
          <div className="inline-flex items-center justify-center w-20 h-20 bg-danger rounded-full mb-4">
            <AlertTriangle size={36} className="text-light" />
          </div>
          <h1 className="text-3xl font-bold text-dark mb-2">Access Denied</h1>
          <p className="text-accent1">
            This device has been blocked. Contact the administrator if you believe this is an error.
          </p>
        </div>
      </AuthLayout>
    );
  }

  // ─── First-run setup ────────────────────────────────────
  // Nothing is seeded: this is the only way to get an account on a new install,
  // and the token that authorises it is printed in the server log.
  if (step === STEPS.SETUP) {
    return (
      <AuthLayout>
        <div className="text-center mb-6">
          <div className="inline-flex items-center justify-center w-16 h-16 bg-dark rounded-full mb-3">
            <KeyRound size={28} className="text-surface1" />
          </div>
          <h1 className="text-2xl font-bold text-dark">Set Up Spore-Music</h1>
          <p className="text-accent1 text-sm mt-1">
            No account exists yet. Enter the setup token from the server log,
            then choose your admin account.
          </p>
        </div>

        <form onSubmit={handleSetup} className="space-y-4">
          <div>
            <label className="block text-dark font-semibold mb-1 text-xs uppercase tracking-wide">
              Setup Token
            </label>
            <input
              type="text" value={setupToken}
              onChange={e => setSetupToken(e.target.value)}
              className="sm-input-lg font-mono"
              placeholder="A1B2-C3D4-E5F6-7890" required autoFocus
            />
            <p className="text-accent1/70 text-xs mt-1">
              Printed at startup as “Open the site and enter this setup token”.
            </p>
          </div>
          <div>
            <label className="block text-dark font-semibold mb-1 text-xs uppercase tracking-wide">
              Username
            </label>
            <input
              type="text" value={setupUser}
              onChange={e => setSetupUser(e.target.value)}
              className="sm-input-lg"
              placeholder="admin" required pattern="[A-Za-z0-9._-]{3,64}"
            />
          </div>
          <div>
            <label className="block text-dark font-semibold mb-1 text-xs uppercase tracking-wide">
              Display Name
            </label>
            <input
              type="text" value={setupDisplay}
              onChange={e => setSetupDisplay(e.target.value)}
              className="sm-input-lg"
              placeholder="What the app calls you (optional)"
            />
          </div>
          <div>
            <label className="block text-dark font-semibold mb-1 text-xs uppercase tracking-wide">
              Password
            </label>
            <input
              type="password" value={setupPass}
              onChange={e => setSetupPass(e.target.value)}
              className="sm-input-lg"
              placeholder="Choose a password (min 8 chars)" required minLength={8}
            />
          </div>
          <div>
            <label className="block text-dark font-semibold mb-1 text-xs uppercase tracking-wide">
              Confirm Password
            </label>
            <input
              type="password" value={setupPassConfirm}
              onChange={e => setSetupPassConfirm(e.target.value)}
              className="sm-input-lg"
              placeholder="Re-enter the password" required minLength={8}
            />
          </div>

          {error && (
            <div className="sm-btn-danger-outline p-3">
              {error}
            </div>
          )}

          <button type="submit" disabled={loading}
            className="sm-btn-block"
          >
            {loading ? 'Creating account...' : 'Create Admin Account'}
          </button>

          <p className="text-xs text-accent1 text-center">
            The token stops working once this succeeds.
          </p>
        </form>
      </AuthLayout>
    );
  }

  // ─── Login form ─────────────────────────────────────────
  if (step === STEPS.LOGIN) {
    // Friendly copy: tell the user WHY they're being asked to sign in
    const loginHint = statusInfo?.deviceKnown
      ? 'We recognize this device — sign in to continue'
      : 'Sign in to continue';

    return (
      <AuthLayout>
        <div className="text-center mb-6">
          <Music size={40} className="text-dark mx-auto mb-2" />
          <h1 className="text-3xl font-bold text-dark">Spore-Music</h1>
          <p className="text-accent1 text-sm">{loginHint}</p>
        </div>

        {regToken && !statusInfo?.deviceTrusted ? (
          <RegisterForm
            regDisplay={regDisplay}
            setRegDisplay={setRegDisplay}
            regUser={regUser}
            setRegUser={setRegUser}
            regPass={regPass}
            setRegPass={setRegPass}
            loading={loading}
            error={error}
            onSubmit={handleRegister}
            onSwitchToLogin={() => setStep(STEPS.LOGIN)}
          />
        ) : (
          <LoginForm
            username={loginUser}
            setUsername={setLoginUser}
            password={loginPass}
            setPassword={setLoginPass}
            loading={loading}
            error={error}
            onSubmit={handleLogin}
            onSwitchToCode={() => { setError(''); setStep(STEPS.CODE); }}
            showRegisterLink={!!regToken}
            onSwitchToRegister={() => setStep(STEPS.REGISTER)}
          />
        )}

        {regToken && statusInfo?.deviceTrusted && (
          <div className="text-center mt-4">
            <span className="text-accent1 text-sm">Don't have an account? </span>
            <button
              type="button"
              onClick={() => setStep(STEPS.REGISTER)}
              className="text-warn font-semibold text-sm hover:underline cursor-pointer"
            >
              Create one here
            </button>
          </div>
        )}
      </AuthLayout>
    );
  }

  // ─── Code entry ─────────────────────────────────────────
  if (step === STEPS.CODE) {
    return (
      <AuthLayout>
        <div className="text-center mb-6">
          <div className="inline-flex items-center justify-center w-16 h-16 bg-dark rounded-full mb-3">
            <Shield size={28} className="text-surface1" />
          </div>
          <h1 className="text-2xl font-bold text-dark">Access Code Required</h1>
          <p className="text-accent1 text-sm mt-1">
            Enter an access code shared with you
          </p>
        </div>

        <CodePrompt
          code={code}
          setCode={setCode}
          loading={loading}
          error={error}
          remaining={codeRemaining}
          onSubmit={handleCode}
        />
      </AuthLayout>
    );
  }

  // ─── Set new password (existing user via code) ─────────
  if (step === STEPS.SET_PASSWORD) {
    return (
      <AuthLayout>
        <div className="text-center mb-6">
          <div className="inline-flex items-center justify-center w-16 h-16 bg-accent1 rounded-full mb-3">
            <Lock size={28} className="text-light" />
          </div>
          <h1 className="text-2xl font-bold text-dark">Set New Password</h1>
          <p className="text-accent1 text-sm mt-1">
            {targetUsername
              ? `Choose a new password for @${targetUsername}`
              : 'Choose a new password for your account'}
          </p>
        </div>

        <form onSubmit={handleSetPassword} className="space-y-4">
          <div>
            <label className="block text-dark font-semibold mb-1 text-xs uppercase tracking-wide">
              New Password
            </label>
            <input
              type="password" value={setPass}
              onChange={e => setSetPass(e.target.value)}
              className="sm-input-lg"
              placeholder="Enter new password (min 6 chars)" required minLength={6} autoFocus
            />
          </div>
          <div>
            <label className="block text-dark font-semibold mb-1 text-xs uppercase tracking-wide">
              Confirm New Password
            </label>
            <input
              type="password" value={setPassConfirm}
              onChange={e => setSetPassConfirm(e.target.value)}
              className="sm-input-lg"
              placeholder="Re-enter new password" required minLength={6}
            />
          </div>

          <p className="text-xs text-accent1 text-center">
            After setting your password, you'll be asked to sign in with it
          </p>

          {error && (
            <div className="sm-btn-danger-outline p-3">
              {error}
            </div>
          )}

          <button type="submit" disabled={loading}
            className="sm-btn-block"
          >
            {loading ? 'Setting password...' : 'Set Password & Continue'}
          </button>
        </form>
      </AuthLayout>
    );
  }

  // ─── Registration (after successful code) ──────────────
  if (step === STEPS.REGISTER) {
    return (
      <AuthLayout>
        <div className="text-center mb-6">
          <div className="inline-flex items-center justify-center w-16 h-16 bg-accent1 rounded-full mb-3">
            <UserPlus size={28} className="text-light" />
          </div>
          <h1 className="text-2xl font-bold text-dark">Create Your Account</h1>
          <p className="text-accent1 text-sm mt-1">
            Set up your username and password
          </p>
        </div>

        <RegisterForm
          regDisplay={regDisplay}
          setRegDisplay={setRegDisplay}
          regUser={regUser}
          setRegUser={setRegUser}
          regPass={regPass}
          setRegPass={setRegPass}
          loading={loading}
          error={error}
          onSubmit={handleRegister}
          onSwitchToLogin={() => setStep(STEPS.LOGIN)}
        />
      </AuthLayout>
    );
  }

  return null;
}

// ─── Shared layout wrapper ──────────────────────────────
function AuthLayout({ children }) {
  return (
    <div className="min-h-screen bg-light flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-surface1 rounded-2xl p-8 shadow-lg border-2 border-accent2">
        {children}
        <p className="text-center mt-6 text-accent1 text-xs">
          Spore-Music — public domain, no warranty
        </p>
      </div>
    </div>
  );
}

// ─── Registration form subcomponent ─────────────────────
function RegisterForm({ regDisplay, setRegDisplay, regUser, setRegUser, regPass, setRegPass, loading, error, onSubmit, onSwitchToLogin }) {
  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <div>
        <label className="block text-dark font-semibold mb-1 text-xs uppercase tracking-wide">
          Display Name
        </label>
        <input
          type="text" value={regDisplay}
          onChange={e => setRegDisplay(e.target.value)}
          className="sm-input-lg"
          placeholder="Your name (e.g. Mom, Dad)" autoFocus
        />
      </div>
      <div>
        <label className="block text-dark font-semibold mb-1 text-xs uppercase tracking-wide">
          Username
        </label>
        <input
          type="text" value={regUser}
          onChange={e => setRegUser(e.target.value)}
          className="sm-input-lg"
          placeholder="Choose a username" required
        />
      </div>
      <div>
        <label className="block text-dark font-semibold mb-1 text-xs uppercase tracking-wide">
          Password
        </label>
        <input
          type="password" value={regPass}
          onChange={e => setRegPass(e.target.value)}
          className="sm-input-lg"
          placeholder="Choose a password" required minLength={6}
        />
      </div>

      {error && (
        <div className="sm-btn-danger-outline p-3">
          {error}
        </div>
      )}

      <button type="submit" disabled={loading}
        className="sm-btn-block"
      >
        {loading ? 'Creating account...' : 'Create Account & Sign In'}
      </button>

      <div className="text-center mt-4">
        <span className="text-accent1 text-sm">Already have an account? </span>
        <button
          type="button"
          onClick={onSwitchToLogin}
          className="text-warn font-semibold text-sm hover:underline cursor-pointer"
        >
          Sign in instead
        </button>
      </div>
    </form>
  );
}

export { AuthGate };
