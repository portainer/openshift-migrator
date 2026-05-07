import { useState, useEffect } from 'react';
import { useMigration } from '../../store/migrationStore';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Badge';
import { WorkloadCard } from '../workloads/WorkloadCard';
import { isManagedByCICD } from '../../lib/translators/deployment';
import api from '../../lib/api';
import styles from './Steps.module.css';

export function Step2Discover({ onNext, onBack }) {
  const { state, update } = useMigration();
  const [namespaces, setNamespaces] = useState([]);
  const [loadingNS, setLoadingNS] = useState(true);
  const [loadingWorkloads, setLoadingWorkloads] = useState(false);
  const [workloads, setWorkloads] = useState([]);
  const [filter, setFilter] = useState('all');
  const connId = state.openshiftConn?.id;

  useEffect(() => {
    if (!connId) return;
    api.get(`/proxy/openshift/${connId}/apis/project.openshift.io/v1/projects`)
      .then(r => setNamespaces((r.data.items || []).map(n => n.metadata.name).sort()))
      .catch(() => setNamespaces([]))
      .finally(() => setLoadingNS(false));
  }, [connId]);

  useEffect(() => {
    if (!state.sourceNamespace) return;
    loadWorkloads(state.sourceNamespace);
  }, [state.sourceNamespace]);

  async function loadWorkloads(ns) {
    setLoadingWorkloads(true);
    try {
      const [deps, dcs] = await Promise.all([
        api.get(`/proxy/openshift/${connId}/apis/apps/v1/namespaces/${ns}/deployments`).then(r => r.data.items || []),
        api.get(`/proxy/openshift/${connId}/apis/apps.openshift.io/v1/namespaces/${ns}/deploymentconfigs`)
          .then(r => r.data.items || []).catch(() => [])
      ]);

      const all = [
        ...deps.map(d => ({ ...d, kind: 'Deployment' })),
        ...dcs.map(d => ({ ...d, kind: 'DeploymentConfig' }))
      ];

      const enriched = all.map(w => {
        const cicd = isManagedByCICD(w);
        return {
          resource: w,
          name: w.metadata.name,
          kind: w.kind,
          replicas: w.spec?.replicas ?? 0,
          image: extractImage(w),
          cicdExcluded: cicd.managed,
          cicdReason: cicd.reason,
          status: cicd.managed ? 'excluded' : 'ready'
        };
      });

      setWorkloads(enriched);
      update({ workloads: enriched, selectedWorkloads: [] });
    } finally {
      setLoadingWorkloads(false);
    }
  }

  function toggleSelect(name) {
    const w = workloads.find(w => w.name === name);
    if (!w || w.cicdExcluded || w.status === 'blocked') return;
    const sel = state.selectedWorkloads;
    const next = sel.includes(name) ? sel.filter(s => s !== name) : [...sel, name];
    update({ selectedWorkloads: next });
  }

  function selectAll() {
    const eligible = workloads.filter(w => !w.cicdExcluded).map(w => w.name);
    update({ selectedWorkloads: eligible });
  }

  const filtered = workloads.filter(w => {
    if (filter === 'all') return true;
    if (filter === 'ready') return w.status === 'ready';
    if (filter === 'excluded') return w.cicdExcluded;
    return true;
  });

  const counts = {
    total: workloads.length,
    eligible: workloads.filter(w => !w.cicdExcluded).length,
    excluded: workloads.filter(w => w.cicdExcluded).length
  };

  const canProceed = state.selectedWorkloads.length > 0;

  return (
    <div className={styles.stepContent}>
      <div className={styles.stepHeader}>
        <h2 className={styles.stepTitle}>Discover workloads</h2>
        <p className={styles.stepSub}>Select a namespace and choose which workloads to migrate. CI/CD and GitOps managed workloads are automatically excluded.</p>
      </div>

      <div className={styles.nsRow}>
        <span className={styles.nsLabel}>Namespace</span>
        <select
          value={state.sourceNamespace || ''}
          onChange={e => update({ sourceNamespace: e.target.value })}
          style={{ maxWidth: 280 }}
          disabled={loadingNS}
        >
          <option value="">{loadingNS ? 'Loading…' : '— select namespace —'}</option>
          {namespaces.map(ns => <option key={ns} value={ns}>{ns}</option>)}
        </select>
      </div>

      {state.sourceNamespace && (
        <>
          <div className={styles.toolbar}>
            <div className={styles.filterBar}>
              {['all', 'ready', 'excluded'].map(f => (
                <button key={f} className={`${styles.filterBtn} ${filter === f ? styles.filterBtnActive : ''}`} onClick={() => setFilter(f)}>
                  {f === 'all' ? `All (${counts.total})` : f === 'ready' ? `Migratable (${counts.eligible})` : `Excluded (${counts.excluded})`}
                </button>
              ))}
            </div>
            <div className={styles.toolbarRight}>
              <Button size="sm" variant="ghost" onClick={selectAll}>Select all migratable</Button>
            </div>
          </div>

          {loadingWorkloads ? (
            <div style={{ color: 'var(--color-text-muted)', fontSize: 13 }}>Loading workloads…</div>
          ) : (
            <div className={styles.workloadList}>
              {filtered.map(w => (
                <WorkloadCard
                  key={w.name}
                  workload={w}
                  selected={state.selectedWorkloads.includes(w.name)}
                  onToggle={() => toggleSelect(w.name)}
                />
              ))}
              {filtered.length === 0 && (
                <div style={{ color: 'var(--color-text-muted)', fontSize: 13 }}>No workloads match this filter.</div>
              )}
            </div>
          )}
        </>
      )}

      <div className={styles.stepFooter}>
        <Button variant="ghost" onClick={onBack}>← Back</Button>
        <Button variant="primary" disabled={!canProceed} onClick={onNext}>
          Continue to Pre-flight ({state.selectedWorkloads.length} selected) →
        </Button>
      </div>
    </div>
  );
}

function extractImage(w) {
  const containers = w.spec?.template?.spec?.containers || [];
  return containers[0]?.image || 'unknown';
}
