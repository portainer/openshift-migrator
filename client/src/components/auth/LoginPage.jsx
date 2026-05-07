import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../store/authStore';
import { Button } from '../ui/Button';
import api from '../../lib/api';
import styles from './LoginPage.module.css';

export function LoginPage() {
  const { login, user } = useAuth();
  const navigate = useNavigate();
  const [mode, setMode] = useState('login'); // 'login' | 'bootstrap'
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (user) { navigate('/migrations'); return; }
    api.get('/api/auth/bootstrap/needed').then(r => {
      if (r.data.needed) setMode('bootstrap');
    }).catch(() => {});
  }, [user]);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      if (mode === 'bootstrap') {
        const r = await api.post('/api/auth/bootstrap', { username, password });
        localStorage.setItem('token', r.data.token);
        window.location.href = '/migrations';
      } else {
        await login(username, password);
        navigate('/migrations');
      }
    } catch (err) {
      setError(err.response?.data?.error || 'Login failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className={styles.page}>
      <div className={styles.card}>
        <div className={styles.header}>
          <div className={styles.logo}><span className={styles.accent}>Portainer</span> Migration Assistant</div>
          {mode === 'bootstrap' && (
            <div className={styles.notice}>First run — create the admin account</div>
          )}
        </div>
        <form onSubmit={handleSubmit} className={styles.form}>
          <div className={styles.field}>
            <label className={styles.label}>Username</label>
            <input value={username} onChange={e => setUsername(e.target.value)} autoFocus autoComplete="username" />
          </div>
          <div className={styles.field}>
            <label className={styles.label}>Password</label>
            <input type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" />
          </div>
          {error && <div className={styles.error}>{error}</div>}
          <Button type="submit" variant="primary" size="lg" disabled={loading || !username || !password}>
            {loading ? 'Signing in…' : mode === 'bootstrap' ? 'Create admin account' : 'Sign in'}
          </Button>
        </form>
      </div>
    </div>
  );
}
