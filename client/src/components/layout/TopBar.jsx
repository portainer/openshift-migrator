import { useAuth } from '../../store/authStore';
import { Button } from '../ui/Button';
import styles from './TopBar.module.css';

export function TopBar() {
  const { user, logout, setTheme } = useAuth();
  const isDark = !user || user.theme !== 'light';

  return (
    <header className={styles.bar}>
      <div className={styles.brand}>
        <span className={styles.logo}>
          <span className={styles.logoAccent}>Portainer</span> Migration Assistant
        </span>
        <span className={styles.version}>v1.0</span>
      </div>
      <div className={styles.right}>
        {user && (
          <>
            <span className={styles.username}>{user.username}</span>
            {user.role === 'admin' && <span className={styles.adminBadge}>admin</span>}
            <button
              className={styles.themeToggle}
              onClick={() => setTheme(isDark ? 'light' : 'dark')}
              title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
            >
              {isDark ? '☀' : '☾'}
            </button>
            <Button variant="ghost" size="sm" onClick={logout}>Sign out</Button>
          </>
        )}
      </div>
    </header>
  );
}
