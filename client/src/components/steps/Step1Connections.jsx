import { useState, useEffect } from 'react';
import { useMigration } from '../../store/migrationStore';
import { Button } from '../ui/Button';
import api from '../../lib/api';
import styles from './Steps.module.css';

export function Step1Connections({ onNext }) {
  const { state, update } = useMigration();
  const [connections, setConnections] = useState({ openshift: [], git: [], portainer: [] });
  const [testing, setTesting] = useState({});
  const [testResults, setTestResults] = useState({});
  const [name, setName] = useState(state.migrationName || '');

  useEffect(() => {
    api.get('/api/connections').then(r => {
      const all = r.data.connections;
      setConnections({
        openshift: all.filter(c => c.type === 'openshift'),
        git: all.filter(c => c.type === 'git'),
        portainer: all.filter(c => c.type === 'portainer')
      });
    });
  }, []);


  async function fetchFull(id) {
    const r = await api.get(`/api/connections/${id}`);
    return r.data.connection;
  }

  async function testConn(id) {
    setTesting(t => ({ ...t, [id]: true }));
    try {
      const r = await api.post(`/api/connections/${id}/test`);
      setTestResults(t => ({ ...t, [id]: { ok: true, msg: r.data.message } }));
    } catch (err) {
      setTestResults(t => ({ ...t, [id]: { ok: false, msg: err.response?.data?.error || 'Failed' } }));
    } finally {
      setTesting(t => ({ ...t, [id]: false }));
    }
  }

  const canProceed = state.openshiftConn && state.gitConn && state.portainerConn && name.trim();

  function handleNext() {
    update({ migrationName: name });
    onNext();
  }

  return (
    <div className={styles.stepContent}>
      <div className={styles.stepHeader}>
        <h2 className={styles.stepTitle}>Configure migration</h2>
        <p className={styles.stepSub}>Select your source OpenShift cluster, Git target, and Portainer instance.</p>
      </div>

      <div className={styles.field}>
        <label className={styles.fieldLabel}>Migration name</label>
        <input value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Production apps — Oct 2025" style={{ maxWidth: 400 }} />
      </div>

      <div className={styles.connGrid}>
        <ConnPicker
          label="OpenShift source"
          desc="The cluster you are migrating from"
          connections={connections.openshift}
          selected={state.openshiftConn}
          onSelect={async c => { const full = await fetchFull(c.id); update({ openshiftConn: full }); setTestResults({}); }}
          onTest={testConn}
          testing={testing}
          testResults={testResults}
          emptyLink="/connections"
          emptyMsg="No OpenShift connections — add one first"
        />
        <ConnPicker
          label="Git target"
          desc="Where translated manifests will be committed"
          connections={connections.git}
          selected={state.gitConn}
          onSelect={async c => { const full = await fetchFull(c.id); update({ gitConn: full }); }}
          onTest={testConn}
          testing={testing}
          testResults={testResults}
          emptyLink="/connections"
          emptyMsg="No Git connections — add one first"
        />
        <ConnPicker
          label="Portainer target"
          desc="The Portainer instance managing the destination cluster"
          connections={connections.portainer}
          selected={state.portainerConn}
          onSelect={async c => { const full = await fetchFull(c.id); update({ portainerConn: full }); }}
          onTest={testConn}
          testing={testing}
          testResults={testResults}
          emptyLink="/connections"
          emptyMsg="No Portainer connections — add one first"
        />
      </div>

      <div className={styles.stepFooter}>
        <Button variant="primary" disabled={!canProceed} onClick={handleNext}>
          Continue to Discover →
        </Button>
      </div>
    </div>
  );
}

function ConnPicker({ label, desc, connections, selected, onSelect, onTest, testing, testResults, emptyMsg, emptyLink }) {
  return (
    <div className={styles.connPicker}>
      <div className={styles.pickerHeader}>
        <span className={styles.pickerLabel}>{label}</span>
        <span className={styles.pickerDesc}>{desc}</span>
      </div>
      {connections.length === 0 ? (
        <div className={styles.pickerEmpty}>
          {emptyMsg} — <a href={emptyLink}>Manage connections</a>
        </div>
      ) : (
        <div className={styles.pickerList}>
          {connections.map(c => {
            const tr = testResults[c.id];
            return (
              <div
                key={c.id}
                className={`${styles.pickerItem} ${selected?.id === c.id ? styles.pickerSelected : ''}`}
                onClick={() => onSelect(c)}
              >
                <div className={styles.pickerItemLeft}>
                  <div className={styles.pickerRadio}>{selected?.id === c.id ? '●' : '○'}</div>
                  <div>
                    <div className={styles.pickerName}>{c.name}</div>
                    <div className={styles.pickerSummary}>{c.summary}</div>
                    {tr && (
                      <div className={`${styles.pickerTest} ${tr.ok ? styles.testOk : styles.testErr}`}>
                        {tr.ok ? '✓' : '✕'} {tr.msg}
                      </div>
                    )}
                  </div>
                </div>
                <Button size="sm" variant="ghost" onClick={e => { e.stopPropagation(); onTest(c.id); }} disabled={testing[c.id]}>
                  {testing[c.id] ? '…' : 'Test'}
                </Button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
