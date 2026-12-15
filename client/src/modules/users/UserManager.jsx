import { useState, useEffect } from 'react';
import { User, ChevronRight, Calendar, Clock, Plus, X, Trash2 } from 'lucide-react';
import { fetchUsers, createUser, deleteUser } from './api';
import UserDetail from './UserDetail';

function formatDate(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString();
}

function timeAgo(iso) {
  if (!iso) return '—';
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

export default function UserManager() {
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [selectedUser, setSelectedUser] = useState(null);
  const [showCreate, setShowCreate] = useState(false);
  const [newUser, setNewUser] = useState({ username: '', display_name: '', password: '', role: 'member' });
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');
  const [deleting, setDeleting] = useState(null); // user id being deleted

  const loadUsers = async () => {
    try {
      setLoading(true);
      const data = await fetchUsers();
      setUsers(data.users || []);
      setError(null);
    } catch (e) {
      setError('Failed to load users');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { loadUsers(); }, []);

  const handleCreate = async () => {
    if (!newUser.username.trim() || !newUser.display_name.trim() || !newUser.password) return;
    setCreating(true);
    setCreateError('');
    try {
      await createUser(newUser.username.trim(), newUser.display_name.trim(), newUser.password, newUser.role);
      setShowCreate(false);
      setNewUser({ username: '', display_name: '', password: '', role: 'member' });
      loadUsers();
    } catch (e) {
      setCreateError(e?.response?.data?.error || 'Failed to create user');
    } finally {
      setCreating(false);
    }
  };

  const handleDeleteUser = async (u, e) => {
    e.stopPropagation();
    if (!confirm(`Permanently delete user "${u.display_name}" (@${u.username})? This will remove all their data.`)) return;
    setDeleting(u.id);
    try {
      await deleteUser(u.id);
      setUsers(prev => prev.filter(x => x.id !== u.id));
    } catch (e) {
      setError(e?.response?.data?.error || 'Failed to delete user');
    } finally {
      setDeleting(null);
    }
  };

  if (selectedUser) {
    return <UserDetail user={selectedUser} onBack={() => setSelectedUser(null)} />;
  }

  return (
    <div className="p-6">
      <div className="mb-6">
        <div className="flex items-center justify-between">
          <h2 className="text-2xl font-bold text-dark flex items-center gap-2">
            <User size={24} />
            User Management
          </h2>
          <button
            onClick={() => setShowCreate(true)}
            className="p-2 rounded-lg bg-accent1 text-light hover:bg-dark transition-colors"
            title="Create user"
          ><Plus size={18} /></button>
        </div>
        <p className="text-accent1 text-sm mt-1">
          Manage users and their whitelisted devices
        </p>
      </div>

      {error && (
        <div className="sm-alert rounded-xl p-3 text-sm mb-4">{error}</div>
      )}

      {loading ? (
        <div className="text-center py-12 text-accent1 animate-pulse">Loading users...</div>
      ) : users.length === 0 ? (
        <div className="text-center py-12">
          <User size={48} className="text-accent2 mx-auto mb-3" />
          <p className="text-accent1 text-lg">No users found</p>
        </div>
      ) : (
        <div className="space-y-2">
          {users.map((u) => (
            <button
              key={u.id}
              onClick={() => setSelectedUser(u)}
              className="w-full text-left rounded-xl p-4 border-2 border-accent2 bg-surface1 hover:bg-surface1/80 hover:shadow-md transition-all flex items-center justify-between group"
            >
              <div className="flex items-center gap-4">
                <div className={`w-10 h-10 rounded-full flex items-center justify-center text-sm font-bold ${
                  u.role === 'admin'
                    ? 'bg-dark text-surface1'
                    : 'bg-accent1 text-light'
                }`}>
                  {u.display_name?.charAt(0).toUpperCase() || '?'}
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-dark">{u.display_name}</span>
                    <span className={`text-xs px-2 py-0.5 rounded-full font-semibold ${
                      u.role === 'admin'
                        ? 'bg-dark/10 text-dark'
                        : 'bg-accent1/20 text-accent1'
                    }`}>
                      {u.role}
                    </span>
                    {!u.is_active && (
                      <span className="text-xs px-2 py-0.5 rounded-full bg-danger/20 text-danger font-semibold">Disabled</span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 text-xs text-accent1 mt-0.5">
                    <span>@{u.username}</span>
                    <span className="flex items-center gap-1">
                      <Calendar size={11} />
                      Joined {formatDate(u.created_at)}
                    </span>
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <div className="text-right text-xs text-accent1">
                  {u.last_login ? (
                    <span className="flex items-center gap-1">
                      <Clock size={11} />
                      {timeAgo(u.last_login)}
                    </span>
                  ) : (
                    <span className="text-accent2">Never logged in</span>
                  )}
                </div>
                <ChevronRight size={18} className="text-accent2 group-hover:text-accent1 transition-colors" />
                {u.username !== 'admin' && (
                  <button
                    onClick={e => handleDeleteUser(u, e)}
                    disabled={deleting === u.id}
                    className="sm-icon-btn text-danger/40 hover:text-danger hover:bg-danger/10 disabled:opacity-30"
                    title="Delete user"
                  ><Trash2 size={16} /></button>
                )}
              </div>
            </button>
          ))}
        </div>
      )}

      {/* Create User Modal */}
      {showCreate && (
        <div className="sm-modal-overlay" onClick={() => setShowCreate(false)}>
          <div className="sm-modal-card" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h3 className="sm-heading">Create User</h3>
              <button onClick={() => setShowCreate(false)} className="p-1 rounded text-accent1 hover:text-dark transition-colors"><X size={18} /></button>
            </div>

            {createError && (
              <div className="sm-alert rounded-lg p-2 text-xs mb-3">{createError}</div>
            )}

            <div className="space-y-3">
              <div>
                <label className="text-xs text-accent1 font-semibold block mb-0.5">Username</label>
                <input type="text" value={newUser.username} onChange={e => setNewUser({...newUser, username: e.target.value})}
                  placeholder="username" className="sm-input" />
              </div>
              <div>
                <label className="text-xs text-accent1 font-semibold block mb-0.5">Display Name</label>
                <input type="text" value={newUser.display_name} onChange={e => setNewUser({...newUser, display_name: e.target.value})}
                  placeholder="Display Name" className="sm-input" />
              </div>
              <div>
                <label className="text-xs text-accent1 font-semibold block mb-0.5">Password</label>
                <input type="password" value={newUser.password} onChange={e => setNewUser({...newUser, password: e.target.value})}
                  placeholder="Password" className="sm-input" />
              </div>
              <div>
                <label className="text-xs text-accent1 font-semibold block mb-0.5">Role</label>
                <select value={newUser.role} onChange={e => setNewUser({...newUser, role: e.target.value})}
                  className="sm-input">
                  <option value="member">member</option>
                  <option value="admin">admin</option>
                </select>
              </div>
            </div>

            <div className="flex gap-2 justify-end mt-5">
              <button onClick={() => setShowCreate(false)}
                className="sm-btn-secondary">Cancel</button>
              <button onClick={handleCreate} disabled={creating}
                className="sm-btn-primary">
                {creating ? 'Creating...' : 'Create'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
