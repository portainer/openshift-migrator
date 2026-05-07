import { Badge } from '../ui/Badge';
import styles from './WorkloadCard.module.css';

export function WorkloadCard({ workload, selected, onToggle }) {
  const { name, kind, replicas, image, cicdExcluded, cicdReason, status } = workload;
  const isSelectable = !cicdExcluded && status !== 'blocked';

  const badgeVariant = cicdExcluded ? 'default' : status === 'ready' ? 'success' : status === 'warn' ? 'warning' : 'danger';
  const badgeLabel = cicdExcluded ? 'Excluded' : status === 'ready' ? 'Ready' : status === 'warn' ? 'Warnings' : 'Blocked';

  return (
    <div
      className={`${styles.card} ${selected ? styles.selected : ''} ${cicdExcluded ? styles.excluded : ''} ${!isSelectable ? styles.notSelectable : ''}`}
      onClick={isSelectable ? onToggle : undefined}
    >
      <div className={styles.left}>
        <div className={`${styles.checkbox} ${selected ? styles.checked : ''} ${!isSelectable ? styles.disabled : ''}`}>
          {selected && <span>✓</span>}
        </div>
        <div className={styles.info}>
          <div className={styles.nameRow}>
            <span className={styles.name}>{name}</span>
            <span className={styles.kind}>{kind}</span>
          </div>
          <div className={styles.meta}>
            <span>{replicas} replica{replicas !== 1 ? 's' : ''}</span>
            <span className={styles.dot}>·</span>
            <span className={styles.image}>{image}</span>
          </div>
          {cicdExcluded && (
            <div className={styles.exclusionReason}>↳ {cicdReason}</div>
          )}
          {workload.warnings?.length > 0 && (
            <div className={styles.warnings}>
              {workload.warnings.slice(0, 2).map((w, i) => (
                <div key={i} className={`${styles.warnItem} ${styles[w.level]}`}>
                  {w.level === 'blocked' ? '✕' : w.level === 'warn' ? '!' : 'i'} {w.message}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      <Badge variant={badgeVariant}>{badgeLabel}</Badge>
    </div>
  );
}
