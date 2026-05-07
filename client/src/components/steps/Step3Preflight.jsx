import { useState, useEffect } from 'react';
import { useMigration } from '../../store/migrationStore';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Badge';
import { StatusIcon } from '../ui/StatusIcon';
import { runPreflightChecks } from '../../lib/preflight/runChecks';
import api from '../../lib/api';
import styles from './Steps.module.css';

const CHECK_LABELS = {
  operators:     'Operators & CRDs',
  storage:       'Storage & CSI',
  network:       'Network & Ingress',
  loadbalancer:  'Load Balancer',
  externaldns:   'ExternalDNS',
  podsecurity:   'Pod Security Admission',
  nodescheduling:'Node Scheduling',
  quotas:           'Resource Quotas',
  imagepullsecrets: 'Image Pull Secrets'
};

export function Step3Preflight({ onNext, onBack }) {
  const { state, update } = useMigration();
  const [portainerEnvs, setPortainerEnvs] = useState([]);
  const [targetNamespace, setTargetNamespace] = useState(state.targetNamespace || '');
  const [targetNSMode, setTargetNSMode] = useState('existing'); // 'existing' | 'new'
  const [existingNS, setExistingNS] = useState([]);
  const [newNSName, setNewNSName] = useState('');
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState(state.preflightResults || null);
  const [acknowledged, setAcknowledged] = useState({});
  const [open, setOpen] = useState({});
  const connId = state.portainerConn?.id;

  useEffect(() => {
    if (!connId) return;
    api.get(`/proxy/portainer/${connId}/endpoints`)
      .then(r => setPortainerEnvs((r.data || []).filter(e => e.Type === 7 || e.Type === 1)))
      .catch(() => {});
  }, [connId]);

  useEffect(() => {
    if (!state.portainerEnvId) return;
    api.get(`/proxy/portainer/${connId}/endpoints/${state.portainerEnvId}/kubernetes/api/v1/namespaces`)
      .then(r => setExistingNS((r.data.items || []).map(n => n.metadata.name)))
      .catch(() => {});
  }, [state.portainerEnvId]);

  async function runChecks() {
    const ns = targetNSMode === 'new' ? newNSName : targetNamespace;
    if (!ns || !state.portainerEnvId) return;
    update({ targetNamespace: ns });
    setRunning(true);
    setResults(null);

    // Collect all source resources referenced by selected workloads
    const sourceResources = state.workloads
      .filter(w => state.selectedWorkloads.includes(w.name))
      .map(w => w.resource);

    try {
      const res = await runPreflightChecks({
        portainerConnId: connId,
        portainerEnvId: state.portainerEnvId,
        workloads: state.selectedWorkloads.map(name => ({ name, targetNamespace: ns })),
        sourceResources
      });
      setResults(res);
      update({ preflightResults: res, targetNamespace: ns });
      // Auto-open failing groups
      const autoOpen = {};
      Object.entries(res).forEach(([k, v]) => { if (v.status !== 'pass') autoOpen[k] = true; });
      setOpen(autoOpen);
    } finally {
      setRunning(false);
    }
  }

  const allChecks = results ? Object.values(results).flatMap(r => r.items) : [];
  const hasBlocks = allChecks.some(i => i.status === 'fail');
  const hasWarnings = allChecks.some(i => i.status === 'warn');
  const warnKeys = results ? Object.entries(results).filter(([, v]) => v.status === 'warn').map(([k]) => k) : [];
  const allWarnsAcknowledged = warnKeys.every(k => acknowledged[k]);
  const canProceed = results && !hasBlocks && (!hasWarnings || allWarnsAcknowledged);

  const badgeVariant = (status) => status === 'pass' ? 'success' : status === 'warn' ? 'warning' : status === 'fail' ? 'danger' : 'default';

  return (
    <div className={styles.stepContent}>
      <div className={styles.stepHeader}>
        <h2 className={styles.stepTitle}>Environment pre-flight</h2>
        <p className={styles.stepSub}>Verify the target cluster has all capabilities required by the selected workloads before translating manifests.</p>
      </div>

      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
        <div className={styles.field} style={{ minWidth: 260 }}>
          <label className={styles.fieldLabel}>Target Portainer environment</label>
          <select value={state.portainerEnvId || ''} onChange={e => update({ portainerEnvId: e.target.value })}>
            <option value="">— select environment —</option>
            {portainerEnvs.map(e => <option key={e.Id} value={e.Id}>{e.Name}</option>)}
          </select>
        </div>

        {state.portainerEnvId && (
          <div className={styles.field} style={{ minWidth: 280 }}>
            <label className={styles.fieldLabel}>Target namespace</label>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <select value={targetNSMode} onChange={e => setTargetNSMode(e.target.value)} style={{ width: 120 }}>
                <option value="existing">Existing</option>
                <option value="new">Create new</option>
              </select>
              {targetNSMode === 'existing' ? (
                <select value={targetNamespace} onChange={e => setTargetNamespace(e.target.value)} style={{ flex: 1 }}>
                  <option value="">— select —</option>
                  {existingNS.map(ns => <option key={ns} value={ns}>{ns}</option>)}
                </select>
              ) : (
                <input value={newNSName} onChange={e => setNewNSName(e.target.value)} placeholder="namespace-name" style={{ flex: 1 }} />
              )}
            </div>
          </div>
        )}
      </div>

      {state.portainerEnvId && (targetNamespace || newNSName) && (
        <div>
          <Button variant="secondary" onClick={runChecks} disabled={running}>
            {running ? 'Running checks…' : results ? 'Re-run checks' : 'Run pre-flight checks'}
          </Button>
        </div>
      )}

      {results && (
        <div className={styles.preflightGrid}>
          {Object.entries(results).map(([key, group]) => (
            <div key={key} className={styles.checkGroup}>
              <div className={styles.checkGroupHeader} onClick={() => setOpen(o => ({ ...o, [key]: !o[key] }))}>
                <StatusIcon status={group.status === 'pass' ? 'pass' : group.status === 'warn' ? 'warn' : 'fail'} size="sm" />
                <span className={styles.checkGroupTitle}>{CHECK_LABELS[key]}</span>
                <Badge variant={badgeVariant(group.status)}>{group.status}</Badge>
                {group.status === 'warn' && (
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--color-warning)', marginLeft: 8 }} onClick={e => e.stopPropagation()}>
                    <input type="checkbox" checked={!!acknowledged[key]} onChange={e => setAcknowledged(a => ({ ...a, [key]: e.target.checked }))} />
                    Acknowledge
                  </label>
                )}
                <span className={`${styles.checkGroupChevron} ${open[key] ? styles.checkGroupChevronOpen : ''}`}>▶</span>
              </div>
              {open[key] && (
                <div className={styles.checkItems}>
                  {group.items.map((item, i) => (
                    <div key={i} className={styles.checkItem}>
                      <StatusIcon status={item.status === 'pass' ? 'pass' : item.status === 'warn' ? 'warn' : item.status === 'fail' ? 'fail' : 'info'} size="sm" />
                      <div className={styles.checkItemText}>
                        <div className={styles.checkItemName}>{item.name}</div>
                        <div className={styles.checkItemMsg}>{item.message}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {results && hasBlocks && (
        <div style={{ padding: '10px 14px', background: 'var(--color-danger-subtle)', border: '1px solid var(--color-danger)', borderRadius: 'var(--radius-md)', fontSize: 12, color: 'var(--color-danger)' }}>
          ✕ One or more checks are blocked. Resolve all failures before proceeding.
        </div>
      )}

      <div className={styles.stepFooter}>
        <Button variant="ghost" onClick={onBack}>← Back</Button>
        <Button variant="primary" disabled={!canProceed} onClick={onNext}>
          Continue to Translate →
        </Button>
      </div>
    </div>
  );
}
