import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { StatusIcon } from '../ui/StatusIcon';
import { useMigration } from '../../store/migrationStore';
import api from '../../lib/api';
import styles from './MigrationsPage.module.css';

export function MigrationsPage() {
  const [migrations, setMigrations] = useState([]);
  const [expanded, setExpanded] = useState({});
  const navigate = useNavigate();
  const { update, reset } = useMigration();

  useEffect(() => { load(); }, []);

  function load() {
    api.get('/api/migrations').then(r => setMigrations(r.data.migrations || []));
  }

  async function handleDelete(id, e) {
    e.stopPropagation();
    if (!confirm('Delete this migration record? This does not affect anything already deployed.')) return;
    await api.delete(`/api/migrations/${id}`);
    load();
  }

  async function handleRerun(m, e) {
    e.stopPropagation();
    reset();
    // Pre-populate store with migration settings — user lands on Step 1 with connections pre-selected
    // Fetch full connections so payload is available
    const [oc, gc, pc] = await Promise.all([
      m.openshift_connection_id ? api.get(`/api/connections/${m.openshift_connection_id}`).then(r => r.data.connection).catch(() => null) : null,
      m.git_connection_id ? api.get(`/api/connections/${m.git_connection_id}`).then(r => r.data.connection).catch(() => null) : null,
      m.portainer_connection_id ? api.get(`/api/connections/${m.portainer_connection_id}`).then(r => r.data.connection).catch(() => null) : null,
    ]);
    update({
      migrationName: `${m.name} (rerun)`,
      openshiftConn: oc,
      gitConn: gc,
      portainerConn: pc,
      sourceNamespace: m.source_namespace,
      targetNamespace: m.target_namespace
    });
    navigate('/migrations/new');
  }

  function toggleExpand(id) {
    setExpanded(e => ({ ...e, [id]: !e[id] }));
  }

  const statusVariant = s =>
    s === 'completed' ? 'success' :
    s === 'failed' ? 'danger' :
    s === 'partial' ? 'warning' :
    s === 'in_progress' ? 'info' : 'default';

  const workloadStatusIcon = s =>
    s === 'completed' ? 'pass' :
    s === 'failed' ? 'fail' :
    s === 'pending' ? 'pending' : 'info';

  return (
    <div className={styles.page}>
      <div className={styles.header}>
        <div>
          <h1 className={styles.title}>Migrations</h1>
          <p className={styles.sub}>Start a new migration or review past runs.</p>
        </div>
        <Button variant="primary" onClick={() => { reset(); navigate('/migrations/new'); }}>+ New migration</Button>
      </div>

      {migrations.length === 0 ? (
        <div className={styles.empty}>
          <div className={styles.emptyTitle}>No migrations yet</div>
          <p className={styles.emptySub}>Start a new migration to move workloads from OpenShift to Portainer-managed Kubernetes via GitOps.</p>
          <Button variant="primary" onClick={() => { reset(); navigate('/migrations/new'); }}>Start first migration</Button>
        </div>
      ) : (
        <div className={styles.list}>
          {migrations.map(m => (
            <div key={m.id} className={styles.card}>
              <div className={styles.cardHeader} onClick={() => toggleExpand(m.id)}>
                <div className={styles.cardLeft}>
                  <div className={styles.cardName}>{m.name}</div>
                  <div className={styles.cardMeta}>
                    <span>{m.source_namespace}</span>
                    <span>→</span>
                    <span>{m.portainer_env_name || 'unknown env'}</span>
                    <span>/</span>
                    <span>{m.target_namespace || 'not set'}</span>
                    <span>·</span>
                    <span>{m.workloads?.length || 0} workload{(m.workloads?.length || 0) !== 1 ? 's' : ''}</span>
                    <span>·</span>
                    <span>{new Date(m.created_at * 1000).toLocaleDateString()}</span>
                  </div>
                </div>
                <div className={styles.cardRight}>
                  <Badge variant={statusVariant(m.status)}>{m.status.replace('_', ' ')}</Badge>
                  <Button size="sm" variant="secondary" onClick={e => handleRerun(m, e)}>Rerun</Button>
                  <Button size="sm" variant="danger" onClick={e => handleDelete(m.id, e)}>Delete</Button>
                  <span className={styles.chevron}>{expanded[m.id] ? '▲' : '▼'}</span>
                </div>
              </div>

              {expanded[m.id] && (
                <div className={styles.cardDetail}>
                  <div className={styles.migrationMeta}>
                    {m.portainer_env_name && (
                      <span className={styles.metaChip}>Target: <code>{m.portainer_env_name} / {m.target_namespace}</code></span>
                    )}
                    {m.git_repo && (
                      <span className={styles.metaChip}>Repo: <code>{m.git_repo}</code></span>
                    )}
                    {m.git_branch && (
                      <span className={styles.metaChip}>Branch: <code>{m.git_branch}</code></span>
                    )}
                    {m.completed_at && (
                      <span className={styles.metaChip}>Completed: <code>{new Date(m.completed_at * 1000).toLocaleString()}</code></span>
                    )}
                  </div>
                  {(!m.workloads || m.workloads.length === 0) ? (
                    <div className={styles.noWorkloads}>No workload records for this migration.</div>
                  ) : (
                    <div className={styles.workloadList}>
                      {m.workloads.map(w => (
                        <div key={w.id} className={styles.workloadRow}>
                          <StatusIcon status={workloadStatusIcon(w.status)} size="sm" />
                          <div className={styles.workloadInfo}>
                            <span className={styles.workloadName}>{w.workload_name}</span>
                            <span className={styles.workloadType}>{w.workload_type}</span>
                          </div>
                          <div className={styles.workloadMeta}>
                            {w.git_path && (
                              <span className={styles.metaChip}>
                                git: <code>{w.git_path}</code>
                              </span>
                            )}
                            {w.portainer_stack_id && (
                              <span className={styles.metaChip}>
                                stack: <code>{w.portainer_stack_id}</code>
                              </span>
                            )}
                          </div>
                          <Badge variant={workloadStatusIcon(w.status) === 'pass' ? 'success' : workloadStatusIcon(w.status) === 'fail' ? 'danger' : 'default'}>
                            {w.status}
                          </Badge>
                          {w.errors?.length > 0 && (
                            <div className={styles.workloadErrors}>
                              {w.errors.map((e, i) => <div key={i} className={styles.errorLine}>✕ {e}</div>)}
                            </div>
                          )}
                          {w.warnings?.length > 0 && (
                            <div className={styles.workloadWarnings}>
                              {w.warnings.map((wn, i) => <div key={i} className={styles.warnLine}>! {wn}</div>)}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
