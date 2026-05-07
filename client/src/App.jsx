import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider } from './store/authStore';
import { MigrationProvider } from './store/migrationStore';
import { ProtectedRoute } from './components/auth/ProtectedRoute';
import { LoginPage } from './components/auth/LoginPage';
import { TopBar } from './components/layout/TopBar';
import { Sidebar } from './components/layout/Sidebar';
import { MigrationsPage } from './components/steps/MigrationsPage';
import { MigrationWizard } from './components/steps/MigrationWizard';
import { ConnectionManager } from './components/connections/ConnectionManager';
import { UserManager } from './components/admin/UserManager';
import { useAuth } from './store/authStore';
import './styles/global.css';

function AppShell({ children }) {
  const { user } = useAuth();
  if (!user) return children;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh' }}>
      <TopBar />
      <div style={{ display: 'flex', flex: 1, overflow: 'hidden' }}>
        <Sidebar />
        <main style={{ flex: 1, overflow: 'auto' }}>{children}</main>
      </div>
    </div>
  );
}

function AppRoutes() {
  return (
    <AppShell>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/migrations" element={<ProtectedRoute><MigrationsPage /></ProtectedRoute>} />
        <Route path="/migrations/new" element={<ProtectedRoute><MigrationWizard /></ProtectedRoute>} />
        <Route path="/connections" element={<ProtectedRoute><ConnectionManager /></ProtectedRoute>} />
        <Route path="/admin/users" element={<ProtectedRoute adminOnly><UserManager /></ProtectedRoute>} />
        <Route path="*" element={<Navigate to="/migrations" replace />} />
      </Routes>
    </AppShell>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <MigrationProvider>
        <BrowserRouter>
          <AppRoutes />
        </BrowserRouter>
      </MigrationProvider>
    </AuthProvider>
  );
}
