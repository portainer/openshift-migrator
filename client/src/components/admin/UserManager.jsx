import { useState, useEffect } from 'react';
import { useAuth } from '../../store/authStore';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Badge';
import api from '../../lib/api';
import styles from './UserManager.module.css';

export function UserManager() {
  const { user: me } = useAuth();
  const [users, setUsers] = useState([]);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ username: '', password: '', role: 'user' });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => { load(); }, []);
  function load() { api.get('/api/users').then(r => setUsers(r.data.users)); }

  async function handleAdd(e) {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      await api.post('/api/users', form);
      setAdding(false);
      setForm({ username: '', password: '', role: 'user' });
      load();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to create user');
    } finally { setSaving(false); }
  }

  async function handleDelete(id) {
    if (!confirm('Delete this user? Their connections and migration history will also be deleted.')) return;
    await api.delete(`/api/users/${id}`);
    load();
  }

  return (
    <div className={styles.page}>
      <div className={styles.header}>
        <div>
          <h1 className={styles.title}>Users</h1>
          <p className={styles.sub}>Manage who can access the migration tool.</p>
        </div>
        <Button variant="primary" size="sm" onClick={() => setAdding(true)}>+ Add user</Button>
      </div>

      {adding && (
        <form onSubmit={handleAdd} className={styles.addForm}>
          <div className={styles.formTitle}>New user</div>
          <div className={styles.formRow}>
            <div className={styles.field}>
              <label className={styles.label}>Username</label>
              <input value={form.username} onChange={e => setForm(f => ({ ...f, username: e.target.value }))} autoFocus />
            </div>
            <div className={styles.field}>
              <label className={styles.label}>Password</label>
              <input type="password" value={form.password} onChange={e => setForm(f => ({ ...f, password: e.target.value }))} />
            </div>
            <div className={styles.field}>
              <label className={styles.label}>Role</label>
              <select value={form.role} onChange={e => setForm(f => ({ ...f, role: e.target.value }))}>
                <option value="user">User</option>
                <option value="admin">Admin</option>
              </select>
            </div>
          </div>
          {error && <div className={styles.error}>{error}</div>}
          <div className={styles.formActions}>
            <Button variant="ghost" type="button" onClick={() => setAdding(false)}>Cancel</Button>
            <Button variant="primary" type="submit" disabled={saving || !form.username || !form.password}>
              {saving ? 'Creating…' : 'Create user'}
            </Button>
          </div>
        </form>
      )}

      <div className={styles.list}>
        {users.map(u => (
          <div key={u.id} className={styles.userRow}>
            <div className={styles.avatar}>{u.username[0].toUpperCase()}</div>
            <div className={styles.userInfo}>
              <span className={styles.username}>{u.username}</span>
              {u.id === me?.id && <span className={styles.you}>(you)</span>}
            </div>
            <Badge variant={u.role === 'admin' ? 'accent' : 'default'}>{u.role}</Badge>
            <span className={styles.date}>{new Date(u.created_at * 1000).toLocaleDateString()}</span>
            {u.id !== me?.id && (
              <Button size="sm" variant="danger" onClick={() => handleDelete(u.id)}>Delete</Button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
