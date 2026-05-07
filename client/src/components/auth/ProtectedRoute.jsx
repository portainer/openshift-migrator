import { Navigate } from 'react-router-dom';
import { useAuth } from '../../store/authStore';

export function ProtectedRoute({ children, adminOnly = false }) {
  const { user, loading } = useAuth();
  if (loading) return <div style={{ padding: 40, color: 'var(--color-text-muted)', fontSize: 13 }}>Loading…</div>;
  if (!user) return <Navigate to="/login" replace />;
  if (adminOnly && user.role !== 'admin') return <Navigate to="/migrations" replace />;
  return children;
}
