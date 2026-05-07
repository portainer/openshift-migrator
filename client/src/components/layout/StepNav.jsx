import styles from './StepNav.module.css';

const STEPS = [
  { n: 1, label: 'Connections' },
  { n: 2, label: 'Discover' },
  { n: 3, label: 'Pre-flight' },
  { n: 4, label: 'Translate' },
  { n: 5, label: 'Migrate' }
];

export function StepNav({ current }) {
  return (
    <div className={styles.nav}>
      {STEPS.map((s, i) => {
        const state = s.n < current ? 'done' : s.n === current ? 'active' : 'future';
        return (
          <div key={s.n} className={styles.item}>
            <div className={`${styles.circle} ${styles[state]}`}>
              {state === 'done' ? '✓' : s.n}
            </div>
            <span className={`${styles.label} ${state === 'future' ? styles.muted : ''}`}>{s.label}</span>
            {i < STEPS.length - 1 && <div className={`${styles.line} ${state === 'done' ? styles.lineDone : ''}`} />}
          </div>
        );
      })}
    </div>
  );
}
