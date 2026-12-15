import { KeyRound } from 'lucide-react';

export default function LoginForm({
  username,
  setUsername,
  password,
  setPassword,
  loading,
  error,
  onSubmit,
  onSwitchToCode,
  showRegisterLink,
  onSwitchToRegister,
}) {
  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <div>
        <label className="block text-dark font-semibold mb-1 text-xs uppercase tracking-wide">
          Username
        </label>
        <input
          type="text" value={username}
          onChange={e => setUsername(e.target.value)}
          className="sm-input-lg"
          placeholder="Your username" autoFocus required
        />
      </div>
      <div>
        <label className="block text-dark font-semibold mb-1 text-xs uppercase tracking-wide">
          Password
        </label>
        <input
          type="password" value={password}
          onChange={e => setPassword(e.target.value)}
          className="sm-input-lg"
          placeholder="Your password" required
        />
      </div>

      {error && (
        <div className="sm-btn-danger-outline p-3">
          {error}
        </div>
      )}

      <button type="submit" disabled={loading}
        className="w-full py-3 rounded-xl bg-dark text-light font-bold hover:bg-accent1 transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
      >
        <KeyRound size={18} />
        {loading ? 'Signing in...' : 'Sign In'}
      </button>

      <div className="text-center mt-4">
        <button
          type="button"
          onClick={onSwitchToCode}
          className="text-accent1 text-sm hover:text-dark underline transition-colors cursor-pointer"
        >
          Enter an Access Code Instead
        </button>
      </div>

      {showRegisterLink && (
        <div className="text-center mt-4">
          <span className="text-accent1 text-sm">Don't have an account? </span>
          <button
            type="button"
            onClick={onSwitchToRegister}
            className="text-warn font-semibold text-sm hover:underline cursor-pointer"
          >
            Create one here
          </button>
        </div>
      )}
    </form>
  );
}
