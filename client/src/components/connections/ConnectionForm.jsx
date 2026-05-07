import { useState } from 'react';
import { Button } from '../ui/Button';
import api from '../../lib/api';
import styles from './ConnectionForm.module.css';

const PROVIDERS = ['github', 'gitlab', 'gitea', 'other'];
const AUTH_TYPES = ['pat', 'ssh'];

export function ConnectionForm({ type, initial, onSave, onCancel }) {
  const [name, setName] = useState(initial?.name || '');
  const [payload, setPayload] = useState(initial?.payload || defaultPayload(type));
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  function set(key, value) {
    setPayload(p => ({ ...p, [key]: value }));
    setTestResult(null);
  }

  async function handleTest() {
    setTesting(true);
    setTestResult(null);
    try {
      const r = await api.post('/api/connections/test', { type, payload });
      setTestResult({ ok: true, message: r.data.message });
    } catch (err) {
      setTestResult({ ok: false, message: err.response?.data?.error || 'Test failed' });
    } finally {
      setTesting(false);
    }
  }

  async function handleSave() {
    setError('');
    setSaving(true);
    try {
      await onSave({ type, name, payload });
    } catch (err) {
      setError(err.response?.data?.error || 'Save failed');
    } finally {
      setSaving(false);
    }
  }

  const titles = { openshift: 'OpenShift Cluster', git: 'Git Target', portainer: 'Portainer Instance' };

  return (
    <div className={styles.form}>
      <div className={styles.formHeader}>
        <h2 className={styles.title}>{initial ? 'Edit' : 'Add'} {titles[type]}</h2>
      </div>

      <div className={styles.field}>
        <label className={styles.label}>Connection name</label>
        <input value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Production OCP Cluster" />
      </div>

      {type === 'openshift' && <OpenShiftFields payload={payload} set={set} />}
      {type === 'git' && <GitFields payload={payload} set={set} />}
      {type === 'portainer' && <PortainerFields payload={payload} set={set} />}

      {testResult && (
        <div className={`${styles.testResult} ${testResult.ok ? styles.ok : styles.err}`}>
          {testResult.ok ? '✓' : '✕'} {testResult.message}
        </div>
      )}

      {error && <div className={styles.errorMsg}>{error}</div>}

      <div className={styles.actions}>
        <Button variant="secondary" onClick={handleTest} disabled={testing}>
          {testing ? 'Testing…' : 'Test connection'}
        </Button>
        <div style={{ flex: 1 }} />
        <Button variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button variant="primary" onClick={handleSave} disabled={saving || !name}>
          {saving ? 'Saving…' : 'Save connection'}
        </Button>
      </div>
    </div>
  );
}

function OpenShiftFields({ payload, set }) {
  return (
    <>
      <div className="field-group">
        <Field label="API URL" value={payload.url} onChange={v => set('url', v)} placeholder="https://api.cluster.example.com:6443" mono />
        <Field label="Bearer token" value={payload.token} onChange={v => set('token', v)} placeholder="eyJhbGciOi…" type="password" mono />
      </div>
      <p className={styles.hint}>Obtain via: <code>oc whoami -t</code></p>
    </>
  );
}

function PortainerFields({ payload, set }) {
  return (
    <>
      <Field label="Portainer URL" value={payload.url} onChange={v => set('url', v)} placeholder="https://portainer.example.com" mono />
      <Field label="API token" value={payload.token} onChange={v => set('token', v)} placeholder="ptr_…" type="password" mono />
      <p className={styles.hint}>Generate via Portainer → Account → Access tokens</p>
    </>
  );
}

function GitFields({ payload, set }) {
  return (
    <>
      <div className={styles.row}>
        <div className={styles.halfField}>
          <label className={styles.label}>Provider</label>
          <select value={payload.provider} onChange={e => set('provider', e.target.value)}>
            {PROVIDERS.map(p => <option key={p} value={p}>{p}</option>)}
          </select>
        </div>
        <div className={styles.halfField}>
          <label className={styles.label}>Authentication</label>
          <select value={payload.authType} onChange={e => set('authType', e.target.value)}>
            {AUTH_TYPES.map(a => <option key={a} value={a}>{a === 'pat' ? 'Personal Access Token' : 'SSH Key'}</option>)}
          </select>
        </div>
      </div>

      {(payload.provider === 'gitea' || payload.provider === 'other') && (
        <Field label="Git server URL" value={payload.url} onChange={v => set('url', v)} placeholder="https://git.internal.example.com" mono />
      )}

      <Field label="Repository (owner/repo)" value={payload.repo} onChange={v => set('repo', v)} placeholder="myorg/kubernetes-manifests" mono />

      {payload.authType === 'pat' && (
        <>
          <Field label="Git username" value={payload.username || ''} onChange={v => set('username', v)} placeholder="your-git-username" mono />
          <Field label="Personal Access Token" value={payload.token} onChange={v => set('token', v)} placeholder="ghp_…" type="password" mono />
          <p style={{ fontSize: 12, color: 'var(--color-text-muted)', marginTop: -8 }}>
            Username is required for private repos and fine-grained PATs. For GitHub classic PATs you can use <code style={{ fontFamily: 'var(--font-mono)', background: 'var(--color-surface-2)', padding: '1px 4px', borderRadius: 3 }}>oauth2</code>.
          </p>
        </>
      )}

      {payload.authType === 'ssh' && (
        <>
          <div className={styles.field}>
            <label className={styles.label}>SSH private key</label>
            <textarea
              value={payload.sshKey || ''}
              onChange={e => set('sshKey', e.target.value)}
              placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
              rows={6}
              style={{ fontFamily: 'var(--font-mono)', fontSize: '11px' }}
            />
          </div>
          <Field label="SSH passphrase (optional)" value={payload.sshPassphrase || ''} onChange={v => set('sshPassphrase', v)} type="password" />
        </>
      )}
    </>
  );
}

function Field({ label, value, onChange, placeholder, type = 'text', mono = false }) {
  return (
    <div className={styles.field}>
      <label className={styles.label}>{label}</label>
      <input
        type={type}
        value={value || ''}
        onChange={e => onChange(e.target.value)}
        placeholder={placeholder}
        style={mono ? { fontFamily: 'var(--font-mono)', fontSize: '12px' } : {}}
      />
    </div>
  );
}

function defaultPayload(type) {
  if (type === 'openshift') return { url: '', token: '' };
  if (type === 'portainer') return { url: '', token: '' };
  if (type === 'git') return { provider: 'github', authType: 'pat', repo: '', token: '', url: '', username: '' };
  return {};
}
