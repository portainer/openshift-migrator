import { createContext, useContext, useState, useEffect } from 'react';
import api from '../lib/api';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const token = localStorage.getItem('token');
    if (!token) { setLoading(false); return; }
    api.get('/api/auth/me')
      .then(r => { setUser(r.data.user); applyTheme(r.data.user.theme || 'dark'); })
      .catch(() => localStorage.removeItem('token'))
      .finally(() => setLoading(false));
  }, []);

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme || 'dark');
  }

  async function setTheme(theme) {
    const r = await api.patch('/api/auth/theme', { theme });
    setUser(r.data.user);
    applyTheme(theme);
  }

  async function login(username, password) {
    const r = await api.post('/api/auth/login', { username, password });
    localStorage.setItem('token', r.data.token);
    setUser(r.data.user);
    applyTheme(r.data.user.theme || 'dark');
    return r.data.user;
  }

  async function logout() {
    await api.post('/api/auth/logout').catch(() => {});
    localStorage.removeItem('token');
    setUser(null);
  }

  return (
    <AuthContext.Provider value={{ user, loading, login, logout, setTheme }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
