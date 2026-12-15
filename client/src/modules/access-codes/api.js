import api from '../../api/client';

export async function fetchAccessCodes() {
  const { data } = await api.get('/access-codes');
  return data;
}

export async function createAccessCode(label, expiresInHours, maxUses, targetUserId) {
  const { data } = await api.post('/access-codes/generate', { label, expiresInHours, maxUses, targetUserId });
  return data;
}

export async function deleteAccessCode(id) {
  const { data } = await api.delete(`/access-codes/${id}`);
  return data;
}

// Re-export the shared users-list call (used by the access-code assignment
// picker) so there is a single /users wrapper in the codebase.
export { fetchUsers } from '../users/api';
