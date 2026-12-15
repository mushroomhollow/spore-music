export default function CodePrompt({ code, setCode, loading, error, remaining, onSubmit }) {
  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <div>
        <input
          type="text" value={code}
          onChange={e => setCode(e.target.value.toUpperCase())}
          className="sm-input-lg text-center text-lg tracking-widest font-bold"
          placeholder="XXXX-XXXX" maxLength={9}
          autoFocus required
        />
        <p className="text-xs text-accent1 text-center mt-1">
          {remaining} attempt{remaining !== 1 ? 's' : ''} remaining
        </p>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-danger/10 border border-danger text-danger text-sm font-semibold text-center">
          {error}
        </div>
      )}

      <button type="submit" disabled={loading}
        className="w-full py-3 rounded-xl bg-dark text-light font-bold hover:bg-accent1 transition-colors disabled:opacity-50"
      >
        {loading ? 'Checking...' : 'Verify Code'}
      </button>
    </form>
  );
}
