import styles from './StatusIcon.module.css';

const icons = {
  pass:    { symbol: '✓', cls: 'pass' },
  warn:    { symbol: '!', cls: 'warn' },
  fail:    { symbol: '✕', cls: 'fail' },
  pending: { symbol: '…', cls: 'pending' },
  running: { symbol: '◌', cls: 'running' },
  info:    { symbol: 'i', cls: 'info' }
};

export function StatusIcon({ status, size = 'md' }) {
  const { symbol, cls } = icons[status] || icons.pending;
  return <span className={`${styles.icon} ${styles[cls]} ${styles[size]}`}>{symbol}</span>;
}
