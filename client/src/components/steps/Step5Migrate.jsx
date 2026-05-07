import { useState } from 'react';
import { useMigration } from '../../store/migrationStore';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Badge';
import { StatusIcon } from '../ui/StatusIcon';
import api from '../../lib/api';
import styles from './Steps.module.css';
import yaml from 'js-yaml';

export function Step5Migrate({ onBack, onComplete }) {
  const { state, update, reset } = useMigration();
  const [branch, setBranch] = useState('migration/' + state.migrationName.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, ''));
  const [pollInterval, setPollInterval] = useState('5m');
  const [started, setStarted] = useState(false);
  const [progress, setProgress] = useState({});  // { workloadName: { git: 'pending'|'running'|'done'|'failed', stack: '...' , sha, stackId, error } }
  const [done, setDone] = useState(false);
  const [dryRunResults, setDryRunResults] = useState(null);
  const [dryRunning, setDryRunning] = useState(false);
  const gitConnId = state.gitConn?.id;
  const portainerConnId = state.portainerConn?.id;

  function setWStatus(name, patch) {
    setProgress(p => ({ ...p, [name]: { ...p[name], ...patch } }));
  }

  async function runDryRun() {
    setDryRunning(true);
    setDryRunResults(null);
    const results = {};

    for (const name of state.selectedWorkloads) {
      const files = state.translatedManifests[name] || [];
      if (files.length === 0) {
        results[name] = [{ status: 'fail', file: 'none', message: 'No manifests generated — go back to Translate step' }];
        continue;
      }

      const workloadResults = [];
      for (const f of files) {
        try {
          // Parse YAML to JSON for the Kubernetes API
          const parsed = yaml.load(f.content);
          const { apiVersion, kind } = parsed;
          if (!apiVersion || !kind) {
            workloadResults.push({ status: 'warn', file: f.name, message: 'Skipped — not a Kubernetes resource' });
            continue;
          }

          // Build the correct API path — no leading slash on apiPath to avoid double-slash
          const [group, version] = apiVersion.includes('/') ? apiVersion.split('/') : ['', apiVersion];
          const apiBase = group
            ? `endpoints/${state.portainerEnvId}/kubernetes/apis/${group}/${version}`
            : `endpoints/${state.portainerEnvId}/kubernetes/api/${version}`;

          const kindPlural = kindToPlural(kind);
          const ns = parsed.metadata?.namespace || state.targetNamespace;
          const apiPath = `${apiBase}/namespaces/${ns}/${kindPlural}`;

          await api.post(
            `/proxy/portainer/${portainerConnId}/${apiPath}`,
            parsed,
            { params: { dryRun: 'All', fieldManager: 'portainer-migrator' } }
          );
          workloadResults.push({ status: 'pass', file: f.name, message: `${kind} passed server-side validation` });
        } catch (err) {
          const msg = err.response?.data?.message || err.message;
          workloadResults.push({ status: 'fail', file: f.name, message: msg });
        }
      }
      results[name] = workloadResults;
    }

    setDryRunResults(results);
    setDryRunning(false);
  }

  function kindToPlural(kind) {
    const map = {
      Deployment: 'deployments', Service: 'services', ConfigMap: 'configmaps',
      Secret: 'secrets', Ingress: 'ingresses', PersistentVolumeClaim: 'persistentvolumeclaims',
      PersistentVolume: 'persistentvolumes', ServiceAccount: 'serviceaccounts',
      NetworkPolicy: 'networkpolicies', Job: 'jobs', CronJob: 'cronjobs',
      StatefulSet: 'statefulsets', DaemonSet: 'daemonsets'
    };
    return map[kind] || kind.toLowerCase() + 's';
  }

  async function runMigration() {
    setStarted(true);
    const results = {}; // local tracker since React state is async

    // Resolve Portainer environment name for audit record
    let portainerEnvName = '';
    try {
      const envsResp = await api.get(`/proxy/portainer/${portainerConnId}/endpoints`);
      const env = (envsResp.data || []).find(e => String(e.Id) === String(state.portainerEnvId));
      portainerEnvName = env?.Name || String(state.portainerEnvId);
    } catch (_) { portainerEnvName = String(state.portainerEnvId); }

    // Always create a fresh migration record for each run
    const mr = await api.post('/api/migrations', {
      name: state.migrationName,
      openshiftConnectionId: state.openshiftConn?.id,
      gitConnectionId: state.gitConn?.id,
      portainerConnectionId: state.portainerConn?.id,
      portainerEnvId: String(state.portainerEnvId),
      portainerEnvName,
      gitRepo: buildRepoURL(state.gitConn?.payload || {}),
      gitBranch: branch,
      sourceNamespace: state.sourceNamespace,
      targetNamespace: state.targetNamespace
    });
    const migrationId = mr.data.migration.id;
    update({ migrationId });

    // Ensure branch exists
    try {
      await api.post(`/proxy/git/${gitConnId}/branch`, { branch });
    } catch (err) {
      console.warn('Branch creation error:', err.message);
    }

    // Register all workloads upfront in the audit log
    const workloadIds = {};
    for (const name of state.selectedWorkloads) {
      const w = state.workloads.find(w => w.name === name);
      const resp = await api.post(`/api/migrations/${migrationId}/workloads`, {
        workloadName: name,
        workloadType: w?.kind || 'Deployment'
      });
      console.log('Workload registration response:', JSON.stringify(resp.data));
      workloadIds[name] = resp.data.id;
    }

    // Process workloads sequentially
    for (const name of state.selectedWorkloads) {
      const files = state.translatedManifests[name] || [];
      if (files.length === 0) {
        setWStatus(name, { git: 'failed', error: 'No translated manifests found' });
        continue;
      }

      // Step A: Commit to git
      setWStatus(name, { git: 'running', stack: 'pending' });
      let sha;
      try {
        const gitFiles = files.map(f => ({ path: `${name}/${f.name}`, content: f.content }));
        const commitResp = await api.post(`/proxy/git/${gitConnId}/commit`, {
          branch,
          message: `feat: migrate ${name} from OpenShift (${state.sourceNamespace})`,
          files: gitFiles
        });
        sha = commitResp.data.sha;
        setWStatus(name, { git: 'done', sha });
        results[name] = { git: 'done' };
      } catch (err) {
        setWStatus(name, { git: 'failed', error: `Git commit failed: ${err.response?.data?.error || err.message}` });
        results[name] = { git: 'failed' };
        await api.patch(`/api/migrations/${migrationId}/workloads/${workloadIds[name]}`, { status: 'failed', errors: [`Git commit failed`] });
        continue;
      }

      // Step B: Create Portainer GitOps stack
      setWStatus(name, { stack: 'running' });
      try {
        const gitPayload = state.gitConn.payload || {};
        // ManifestFile = primary file, AdditionalFiles = the rest
        const workloadFiles = (state.translatedManifests[name] || []).map(f => `${name}/${f.name}`);
        // Fall back to known path if manifests weren't regenerated (e.g. on rerun)
        const primaryManifest = workloadFiles.find(f => f.includes('deployment'))
          || workloadFiles[0]
          || `${name}/deployment.yaml`;
        const additionalFiles = workloadFiles.filter(f => f !== primaryManifest);

        const stackBody = {
          StackName: `${state.migrationName}-${name}`.replace(/[^a-z0-9-]/gi, '-').toLowerCase(),
          RepositoryURL: buildRepoURL(gitPayload),
          RepositoryReferenceName: `refs/heads/${branch}`,
          ManifestFile: primaryManifest,
          AdditionalFiles: additionalFiles.length > 0 ? additionalFiles : undefined,
          Namespace: state.targetNamespace,
          ComposeFormat: false,
          TLSSkipVerify: true,
          AutoUpdate: {
            Interval: pollInterval,
            ForceUpdate: false,
            ForcePullImage: false
          },
          ...(gitPayload.authType === 'pat' ? {
            RepositoryAuthentication: true,
            RepositoryAuthorizationType: 0,
            RepositoryUsername: gitPayload.username || 'oauth2',
            RepositoryPassword: gitPayload.token
          } : {
            RepositoryAuthentication: false
          })
        };

        const stackResp = await api.post(
          `/proxy/portainer/${portainerConnId}/stacks/create/kubernetes/repository?endpointId=${state.portainerEnvId}`,
          stackBody
        );
        console.log('Portainer stack response:', JSON.stringify(stackResp.data));
        // Kubernetes stacks return {"Output":""} on success, not {"Id":...}
        const stackId = stackResp.data?.Id || stackResp.data?.Output || 'created';
        setWStatus(name, { stack: 'done', stackId });
        results[name] = { ...results[name], stack: 'done' };

        await api.patch(`/api/migrations/${migrationId}/workloads/${workloadIds[name]}`, { status: 'completed', gitPath: `${name}/`, portainerStackId: String(stackId || ''), commitSha: sha });
      } catch (err) {
        setWStatus(name, { stack: 'failed', error: `Portainer stack creation failed: ${err.response?.data?.message || err.message}` });
        results[name] = { ...results[name], stack: 'failed' };
      }
    }

    const successCount = Object.values(results).filter(p => p.stack === 'done').length;
    const failCount = Object.values(results).filter(p => p.git === 'failed' || p.stack === 'failed').length;
    const finalStatus = successCount === 0 ? 'failed' : failCount > 0 ? 'partial' : 'completed';
    await api.patch(`/api/migrations/${migrationId}/status`, { status: finalStatus });
    setDone(true);
  }

  const gitPayload = state.gitConn?.payload || {};
  const repoURL = buildRepoURL(gitPayload);

  const total = state.selectedWorkloads.length;
  const succeeded = Object.values(progress).filter(p => p.stack === 'done').length;
  const failed = Object.values(progress).filter(p => p.git === 'failed' || p.stack === 'failed').length;

  return (
    <div className={styles.stepContent}>
      <div className={styles.stepHeader}>
        <h2 className={styles.stepTitle}>Migrate</h2>
        <p className={styles.stepSub}>Manifests will be committed to git and GitOps stacks created in Portainer — one per workload.</p>
      </div>

      {!started && (
        <>
          <div style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-lg)', padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--color-text-primary)' }}>Migration summary</div>
            <div className={styles.summaryGrid}>
              <div className={styles.summaryCard}><div className={styles.summaryCardLabel}>Workloads</div><div className={styles.summaryCardValue}>{total}</div></div>
              <div className={styles.summaryCard}><div className={styles.summaryCardLabel}>Git repo</div><div style={{ fontSize: 12, fontFamily: 'var(--font-mono)', color: 'var(--color-text-secondary)', marginTop: 4, wordBreak: 'break-all' }}>{repoURL}</div></div>
              <div className={styles.summaryCard}><div className={styles.summaryCardLabel}>Source namespace</div><div style={{ fontSize: 14, fontFamily: 'var(--font-mono)', color: 'var(--color-text-primary)', marginTop: 4 }}>{state.sourceNamespace}</div></div>
              <div className={styles.summaryCard}><div className={styles.summaryCardLabel}>Target namespace</div><div style={{ fontSize: 14, fontFamily: 'var(--font-mono)', color: 'var(--color-text-primary)', marginTop: 4 }}>{state.targetNamespace}</div></div>
            </div>

            <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
              <div className={styles.field} style={{ flex: 1, minWidth: 240 }}>
                <label className={styles.fieldLabel}>Git branch name</label>
                <input value={branch} onChange={e => setBranch(e.target.value)} style={{ fontFamily: 'var(--font-mono)' }} />
              </div>
              <div className={styles.field} style={{ minWidth: 180 }}>
                <label className={styles.fieldLabel}>GitOps poll interval</label>
                <select value={pollInterval} onChange={e => setPollInterval(e.target.value)}>
                  <option value="5m">5 minutes</option>
                  <option value="15m">15 minutes</option>
                  <option value="30m">30 minutes</option>
                  <option value="1h">1 hour</option>
                  <option value="24h">24 hours (manual)</option>
                </select>
              </div>
            </div>
          </div>

          <div style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-lg)', padding: 16 }}>
            <div style={{ fontSize: 12, fontWeight: 500, color: 'var(--color-text-secondary)', marginBottom: 10 }}>For each workload the tool will:</div>
            <ol style={{ fontSize: 12, color: 'var(--color-text-secondary)', paddingLeft: 20, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <li>Commit translated YAML to <code style={{ fontFamily: 'var(--font-mono)', background: 'var(--color-surface-2)', padding: '1px 4px', borderRadius: 3 }}>{'{workload-name}/'}</code> on branch <code style={{ fontFamily: 'var(--font-mono)', background: 'var(--color-surface-2)', padding: '1px 4px', borderRadius: 3 }}>{branch}</code></li>
              <li>Create a Portainer GitOps stack pointing at that path and branch</li>
              <li>Each workload succeeds or fails independently — failures do not block remaining workloads</li>
            </ol>
          </div>
        </>
      )}

      {started && (
        <div className={styles.migrateList}>
          {state.selectedWorkloads.map(name => {
            const p = progress[name] || { git: 'pending', stack: 'pending' };
            const overallStatus = p.git === 'failed' || p.stack === 'failed' ? 'fail'
              : p.stack === 'done' ? 'pass'
              : p.git === 'running' || p.stack === 'running' ? 'running'
              : 'pending';

            return (
              <div key={name} className={styles.migrateItem}>
                <div className={styles.migrateItemHeader}>
                  <StatusIcon status={overallStatus} />
                  <span className={styles.migrateItemName}>{name}</span>
                  {p.stack === 'done' && <Badge variant="success">Migrated</Badge>}
                  {(p.git === 'failed' || p.stack === 'failed') && <Badge variant="danger">Failed</Badge>}
                </div>
                <div className={styles.migrateSteps}>
                  <div className={styles.migrateStep}>
                    <StatusIcon status={p.git === 'done' ? 'pass' : p.git === 'running' ? 'running' : p.git === 'failed' ? 'fail' : 'pending'} size="sm" />
                    <span>Commit to git{p.sha ? ` — ${p.sha.slice(0, 7)}` : ''}</span>
                  </div>
                  <div className={styles.migrateStep}>
                    <StatusIcon status={p.stack === 'done' ? 'pass' : p.stack === 'running' ? 'running' : p.stack === 'failed' ? 'fail' : 'pending'} size="sm" />
                    <span>Create Portainer GitOps stack{p.stackId ? ` — ID ${p.stackId}` : ''}</span>
                  </div>
                  {p.error && <div style={{ fontSize: 11, color: 'var(--color-danger)', marginLeft: 28 }}>{p.error}</div>}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {done && (
        <div style={{ padding: '16px', background: succeeded === total ? 'var(--color-success-subtle)' : 'var(--color-warning-subtle)', border: `1px solid ${succeeded === total ? 'var(--color-success)' : 'var(--color-warning)'}`, borderRadius: 'var(--radius-md)', display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ fontSize: 13, fontWeight: 500, color: succeeded === total ? 'var(--color-success)' : 'var(--color-warning)' }}>
            Migration complete — {succeeded}/{total} workloads succeeded{failed > 0 ? `, ${failed} failed` : ''}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '5px 14px', fontSize: 12, alignItems: 'center' }}>
            <span style={{ color: 'var(--color-text-muted)' }}>Repository</span>
            <code style={{ fontFamily: 'var(--font-mono)', color: 'var(--color-text-primary)', wordBreak: 'break-all' }}>{repoURL}</code>
            <span style={{ color: 'var(--color-text-muted)' }}>Branch</span>
            <code style={{ fontFamily: 'var(--font-mono)', color: 'var(--color-text-primary)' }}>{branch}</code>
            {state.selectedWorkloads.map(name => {
              const p = progress[name];
              if (!p) return null;
              return [
                <span key={name + '-l'} style={{ color: 'var(--color-text-muted)' }}>{name}</span>,
                <span key={name + '-v'} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  {p.sha ? <code style={{ fontFamily: 'var(--font-mono)', color: 'var(--color-text-primary)' }}>{p.sha}</code> : null}
                  <span style={{ color: 'var(--color-text-muted)', fontSize: 11 }}>path: {name}/</span>
                  {p.stack === 'done' ? <span style={{ color: 'var(--color-success)', fontSize: 11 }}>✓ GitOps stack created</span> : <span style={{ color: 'var(--color-danger)', fontSize: 11 }}>✕ stack failed</span>}
                </span>
              ];
            })}
          </div>
          <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
            Portainer will poll git every 5 minutes and apply any changes automatically.
          </div>
        </div>
      )}

      {!started && dryRunResults && (
        <div style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-lg)', padding: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--color-text-primary)' }}>Dry-run validation results</div>
          {Object.entries(dryRunResults).map(([name, results]) => (
            <div key={name}>
              <div style={{ fontSize: 12, fontWeight: 500, color: 'var(--color-text-secondary)', marginBottom: 4 }}>{name}</div>
              {results.map((r, i) => (
                <div key={i} style={{ fontSize: 12, display: 'flex', gap: 8, alignItems: 'flex-start', marginBottom: 2 }}>
                  <span style={{ color: r.status === 'pass' ? 'var(--color-success)' : r.status === 'warn' ? 'var(--color-warning)' : 'var(--color-danger)', flexShrink: 0 }}>
                    {r.status === 'pass' ? '✓' : r.status === 'warn' ? '!' : '✕'}
                  </span>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--color-text-muted)', flexShrink: 0 }}>{r.file}</span>
                  <span style={{ color: r.status === 'pass' ? 'var(--color-text-secondary)' : r.status === 'warn' ? 'var(--color-warning)' : 'var(--color-danger)' }}>{r.message}</span>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      <div className={styles.stepFooter}>
        {!started && <Button variant="ghost" onClick={onBack}>← Back</Button>}
        {!started && (
          <Button variant="secondary" onClick={runDryRun} disabled={dryRunning || !branch.trim()}>
            {dryRunning ? 'Validating…' : 'Dry-run validate'}
          </Button>
        )}
        {!started && (
          <Button variant="primary" onClick={runMigration} disabled={!branch.trim()}>
            Start migration
          </Button>
        )}
        {done && <Button variant="secondary" onClick={() => { reset(); window.location.href = '/migrations'; }}>Back to migrations</Button>}
      </div>
    </div>
  );
}

function buildRepoURL(payload) {
  const { provider, repo, url } = payload;
  if (provider === 'github') return `https://github.com/${repo}`;
  if (provider === 'gitlab') return `${url || 'https://gitlab.com'}/${repo}`;
  return `${url || ''}/${repo}`;
}
