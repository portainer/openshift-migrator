import { NavLink } from 'react-router-dom';
import { useAuth } from '../../store/authStore';
import styles from './Sidebar.module.css';

const navItems = [
  { to: '/migrations', label: 'Migrations', icon: '⇄' },
  { to: '/connections', label: 'Connections', icon: '⬡' },
];

const adminItems = [
  { to: '/admin/users', label: 'Users', icon: '◈' },
];

export function Sidebar() {
  const { user } = useAuth();

  return (
    <aside className={styles.sidebar}>
      <nav className={styles.nav}>
        <div className={styles.section}>
          {navItems.map(item => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) => `${styles.item} ${isActive ? styles.active : ''}`}
            >
              <span className={styles.icon}>{item.icon}</span>
              {item.label}
            </NavLink>
          ))}
        </div>
        {user?.role === 'admin' && (
          <div className={styles.section}>
            <div className={styles.sectionLabel}>Admin</div>
            {adminItems.map(item => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) => `${styles.item} ${isActive ? styles.active : ''}`}
              >
                <span className={styles.icon}>{item.icon}</span>
                {item.label}
              </NavLink>
            ))}
          </div>
        )}
      </nav>
    </aside>
  );
}
