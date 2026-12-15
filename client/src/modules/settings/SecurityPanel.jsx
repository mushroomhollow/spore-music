import { useState, useEffect, useCallback } from 'react';
import {
  Monitor, Smartphone, RefreshCw, ShieldAlert, ShieldCheck,
  Ban, Unlock, History, Loader2, LogOut, X,
} from 'lucide-react';
import {
  getAdminSessions, revokeAdminSession,
  getAdminDevices, revokeAdminDevice,
  getAdminAudit, getAdminIps, unblockIp, blockIp,
} from '../auth/api';

const EVENT_LABELS = {
  login_success: { label: 'Login', cls: 'bg-accent1/15 text-accent1 border-accent1/40' },
  login_fail: { label: 'Failed login', cls: 'bg-danger/15 text-danger border-danger/40' },
  code_success: { label: 'Code redeemed', cls: 'bg-accent1/15 text-accent1 border-accent1/40' },
  code_fail: { label: 'Failed code', cls: 'bg-danger/15 text-danger border-danger/40' },
  register: { label: 'Registered', cls: 'bg-accent1/15 text-accent1 border-accent1/40' },
  auto_login: { label: 'Auto login', cls: 'bg-accent1/10 text-accent1 border-accent1/30' },
  logout: { label: 'Logout', cls: 'bg-accent2/15 text-accent1 border-accent2/40' },
  password_change: { label: 'Password changed', cls: 'bg-accent2/15 text-accent1 border-accent2/40' },
  revoke: { label: 'Revoked', cls: 'bg-[#f3702a]/15 text-[#f3702a] border-[#f3702a]/40' },
  blacklist: { label: 'Blocked', cls: 'bg-danger/15 text-danger border-danger/40' },
  bootstrap: { label: 'Bootstrap', cls: 'bg-accent1/10 text-accent1 border-accent1/30' },
};

function EventBadge({ event }) {
  const meta = EVENT_LABELS[event] || { label: event, cls: 'bg-accent1/10 text-accent1 border-accent1/30' };
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold border shrink-0 ${meta.cls}`}>
      {meta.label}
    </span>
  );
}

function fmtTime(ts) {
  if (!ts) return '—';
  return new Date(ts).toLocaleString();
}

function SectionCard({ title, icon: Icon, children, action }) {
  return (
    <div className="bg-surface1 border-2 border-accent2/20 rounded-2xl p-4">
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-dark font-bold text-base flex items-center gap-2">
          <Icon size={16} className="text-accent1" />
          {title}
        </h3>
        {action}
      </div>
      {children}
    </div>
  );
}

// ─── Devices ──────────────────────────────────────────────────
function DevicesSection({ devices, onChanged }) {
  const [working, setWorking] = useState(null);

  const handleRevoke = async (dev) => {
    setWorking(dev.id);
    try {
      await revokeAdminDevice(dev.id);
      onChanged();
    } finally {
      setWorking(null);
    }
  };

  if (devices.length === 0) {
    return <p className="text-sm text-accent1">No devices registered yet.</p>;
  }

  return (
    <div className="space-y-1.5">
      {devices.map(dev => (
        <div key={dev.id} className="flex items-center gap-3 px-3 py-2.5 rounded-xl hover:bg-accent1/5 transition-colors">
          <Smartphone size={16} className="text-accent1 shrink-0" />
          <div className="flex-1 min-w-0">
            <span className="block text-sm font-semibold text-dark truncate">
              {dev.device_id.slice(0, 13)}…
              <span className="ml-2 text-xs font-normal text-accent1">
                {dev.username || 'unassigned'}
              </span>
            </span>
            <span className="block text-xs text-accent1 truncate">
              Last seen {fmtTime(dev.last_seen_at)} · {dev.last_ip || '—'}
            </span>
          </div>
          {dev.has_active_token ? (
            <span className="px-2 py-0.5 rounded-full text-[11px] font-bold border bg-accent1/15 text-accent1 border-accent1/40 shrink-0">
              trusted
            </span>
          ) : (
            <span className="px-2 py-0.5 rounded-full text-[11px] font-bold border bg-accent2/15 text-accent1 border-accent2/40 shrink-0">
              no token
            </span>
          )}
          <button
            onClick={() => handleRevoke(dev)}
            disabled={working === dev.id}
            className="sm-icon-btn text-danger/60 hover:text-danger hover:bg-danger/10 disabled:opacity-40 shrink-0"
            title={`Revoke device ${dev.device_id.slice(0, 13)}…`}
          >
            {working === dev.id ? <Loader2 size={16} className="animate-spin" /> : <X size={16} />}
          </button>
        </div>
      ))}
    </div>
  );
}

// ─── Sessions ─────────────────────────────────────────────────
function SessionsSection({ sessions, onChanged }) {
  const [working, setWorking] = useState(null);

  const handleRevoke = async (sess) => {
    setWorking(sess.id);
    try {
      await revokeAdminSession(sess.id);
      onChanged();
    } finally {
      setWorking(null);
    }
  };

  if (sessions.length === 0) {
    return <p className="text-sm text-accent1">No active sessions.</p>;
  }

  return (
    <div className="space-y-1.5">
      {sessions.map(sess => (
        <div key={sess.id} className="flex items-center gap-3 px-3 py-2.5 rounded-xl hover:bg-accent1/5 transition-colors">
          <Monitor size={16} className="text-accent1 shrink-0" />
          <div className="flex-1 min-w-0">
            <span className="block text-sm font-semibold text-dark truncate">
              {sess.username || 'unknown user'}
            </span>
            <span className="block text-xs text-accent1 truncate">
              {sess.session_ip || sess.device_last_ip || '—'} · since {fmtTime(sess.create_date)} · expires {fmtTime(sess.expire_date)}
            </span>
          </div>
          <button
            onClick={() => handleRevoke(sess)}
            disabled={working === sess.id}
            className="sm-icon-btn text-danger/60 hover:text-danger hover:bg-danger/10 disabled:opacity-40 shrink-0"
            title="Revoke session"
          >
            {working === sess.id ? <Loader2 size={16} className="animate-spin" /> : <X size={16} />}
          </button>
        </div>
      ))}
    </div>
  );
}

// ─── Login activity ───────────────────────────────────────────
function AuditSection({ entries }) {
  if (entries.length === 0) {
    return <p className="text-sm text-accent1">No activity recorded yet.</p>;
  }
  return (
    <div className="space-y-1.5 max-h-72 overflow-y-auto pr-1">
      {entries.map(entry => (
        <div key={entry.id} className="flex items-center gap-3 px-3 py-2 rounded-xl hover:bg-accent1/5 transition-colors">
          <EventBadge event={entry.event} />
          <div className="flex-1 min-w-0">
            <span className="block text-sm font-semibold text-dark truncate">
              {entry.username || '—'}
            </span>
            <span className="block text-xs text-accent1 truncate">
              {entry.ip || '—'} · {entry.device_id ? `${entry.device_id.slice(0, 13)}…` : 'no device'} · {fmtTime(entry.created_at)}
            </span>
          </div>
          {entry.detail && (
            <span className="text-[11px] text-accent1/70 truncate max-w-[140px] shrink-0" title={entry.detail}>
              {entry.detail}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

// ─── IPs ──────────────────────────────────────────────────────
function IpsSection({ ips, onChanged }) {
  const [newIp, setNewIp] = useState('');
  const [busy, setBusy] = useState(false);

  const blocked = ips.filter(ip => ip.blacklisted);
  const known = ips.filter(ip => !ip.blacklisted && ip.whitelisted);

  const handleUnblock = async (ip) => {
    setBusy(true);
    try {
      await unblockIp(ip.ip);
      onChanged();
    } finally {
      setBusy(false);
    }
  };

  const handleBlock = async (e) => {
    e.preventDefault();
    if (!newIp.trim()) return;
    setBusy(true);
    try {
      await blockIp(newIp.trim());
      setNewIp('');
      onChanged();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h4 className="text-xs uppercase tracking-wide text-accent1 font-bold mb-2">Blocked</h4>
        {blocked.length === 0 ? (
          <p className="text-sm text-accent1">Nothing blocked.</p>
        ) : (
          <div className="space-y-1.5">
            {blocked.map(ip => (
              <div key={ip.id} className="flex items-center gap-3 px-3 py-2 rounded-xl bg-danger/5 hover:bg-danger/10 transition-colors">
                <ShieldAlert size={16} className="text-danger shrink-0" />
                <div className="flex-1 min-w-0">
                  <span className="block text-sm font-semibold text-dark truncate font-mono">{ip.ip}</span>
                  {ip.notes && <span className="block text-xs text-accent1 truncate">{ip.notes}</span>}
                </div>
                <button
                  onClick={() => handleUnblock(ip)}
                  disabled={busy}
                  className="sm-btn-secondary px-3 py-1.5 text-xs font-semibold shrink-0 disabled:opacity-40"
                >
                  <Unlock size={13} className="inline mr-1" />
                  Unblock
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div>
        <h4 className="text-xs uppercase tracking-wide text-accent1 font-bold mb-2">Known networks</h4>
        {known.length === 0 ? (
          <p className="text-sm text-accent1">No trusted IPs yet.</p>
        ) : (
          <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
            {known.map(ip => (
              <div key={ip.id} className="flex items-center gap-3 px-3 py-2 rounded-xl hover:bg-accent1/5 transition-colors">
                <ShieldCheck size={16} className="text-accent1 shrink-0" />
                <div className="flex-1 min-w-0">
                  <span className="block text-sm font-semibold text-dark truncate font-mono">{ip.ip}</span>
                  <span className="block text-xs text-accent1 truncate">
                    Last auth {fmtTime(ip.last_auth_at)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <form onSubmit={handleBlock} className="flex items-center gap-2">
        <input
          type="text"
          value={newIp}
          onChange={e => setNewIp(e.target.value)}
          className="sm-input flex-1"
          placeholder="Block an IP address (e.g. 203.0.113.5)"
        />
        <button type="submit" disabled={busy || !newIp.trim()} className="sm-btn-danger px-3 py-2 text-xs font-semibold shrink-0 disabled:opacity-40">
          <Ban size={13} className="inline mr-1" />
          Block
        </button>
      </form>
    </div>
  );
}

// ─── Main panel ───────────────────────────────────────────────
export default function SecurityPanel() {
  const [devices, setDevices] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [audit, setAudit] = useState([]);
  const [ips, setIps] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [d, s, a, i] = await Promise.all([
        getAdminDevices(),
        getAdminSessions(),
        getAdminAudit(100),
        getAdminIps(),
      ]);
      setDevices(d.devices || []);
      setSessions(s.sessions || []);
      setAudit(a.entries || []);
      setIps(i.ips || []);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to load security data');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 size={24} className="animate-spin text-accent1" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-sm text-accent1">
          Devices, sessions, login activity and blocked networks. Changes apply immediately.
        </p>
        <button onClick={load} className="sm-btn-secondary px-3 py-1.5 text-xs font-semibold shrink-0">
          <RefreshCw size={13} className="inline mr-1" />
          Refresh
        </button>
      </div>

      {error && <div className="sm-alert bg-danger/10 text-danger text-sm p-3 rounded-xl">{error}</div>}

      <SectionCard title="Devices" icon={Smartphone}>
        <DevicesSection devices={devices} onChanged={load} />
      </SectionCard>

      <SectionCard title="Active Sessions" icon={Monitor}>
        <SessionsSection sessions={sessions} onChanged={load} />
      </SectionCard>

      <SectionCard title="Login Activity" icon={History}>
        <AuditSection entries={audit} />
      </SectionCard>

      <SectionCard title="IP Addresses" icon={ShieldAlert}>
        <IpsSection ips={ips} onChanged={load} />
      </SectionCard>

      <p className="text-[11px] text-accent1/70">
        <LogOut size={11} className="inline mr-1" />
        Tip: use Change Password to rotate credentials, and revoke any device you no longer use.
      </p>
    </div>
  );
}
