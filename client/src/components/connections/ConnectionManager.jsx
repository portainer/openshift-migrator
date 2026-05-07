import { useState, useEffect } from 'react';
import api from '../../lib/api';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Badge';
import { ConnectionForm } from './ConnectionForm';
import styles from './ConnectionManager.module.css';

export function ConnectionManager() {
  const [connections, setConnections] = useState([]);
  const [adding, setAdding] = useState(null); // 'openshift' | 'git' | 'portainer'
  const [editing, setEditing] = useState(null);
  const [testing, setTesting] = useState({});
  const [testResults, setTestResults] = useState({});

  useEffect(() => { load(); }, []);

  async function load() {
    const r = await api.get('/api/connections');
    setConnections(r.data.connections);
  }

  async function handleSave(data) {
    if (editing) {
      await api.put(`/api/connections/${editing.id}`, data);
    } else {
      await api.post('/api/connections', data);
    }
    setAdding(null);
    setEditing(null);
    load();
  }

  async function handleDelete(id) {
    if (!confirm('Delete this connection?')) return;
    await api.delete(`/api/connections/${id}`);
    load();
  }

  async function handleTest(id) {
    setTesting(t => ({ ...t, [id]: true }));
    try {
      const r = await api.post(`/api/connections/${id}/test`);
      setTestResults(t => ({ ...t, [id]: { ok: true, message: r.data.message } }));
    } catch (err) {
      setTestResults(t => ({ ...t, [id]: { ok: false, message: err.response?.data?.error || 'Test failed' } }));
    } finally {
      setTesting(t => ({ ...t, [id]: false }));
    }
  }

  const grouped = {
    openshift: connections.filter(c => c.type === 'openshift'),
    git: connections.filter(c => c.type === 'git'),
    portainer: connections.filter(c => c.type === 'portainer')
  };

  const typeLabels = { openshift: 'OpenShift Clusters', git: 'Git Targets', portainer: 'Portainer Instances' };
  const typeAccents = { openshift: 'danger', git: 'info', portainer: 'accent' };

  if (adding || editing) {
    return (
      <div className={styles.page}>
        <ConnectionForm
          type={adding || editing?.type}
          initial={editing}
          onSave={handleSave}
          onCancel={() => { setAdding(null); setEditing(null); }}
        />
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <div className={styles.header}>
        <div>
          <h1 className={styles.title}>Connections</h1>
          <p className={styles.sub}>Saved OpenShift, Git, and Portainer connections — private to your account.</p>
        </div>
        <div className={styles.addBtns}>
          <Button size="sm" variant="secondary" onClick={() => setAdding('openshift')}>+ OpenShift</Button>
          <Button size="sm" variant="secondary" onClick={() => setAdding('git')}>+ Git</Button>
          <Button size="sm" variant="secondary" onClick={() => setAdding('portainer')}>+ Portainer</Button>
        </div>
      </div>

      {Object.entries(grouped).map(([type, items]) => (
        <div key={type} className={styles.section}>
          <div className={styles.sectionHeader}>
            <span className={styles.sectionTitle}>{typeLabels[type]}</span>
            <span className={styles.count}>{items.length}</span>
          </div>
          {items.length === 0 ? (
            <div className={styles.empty}>No {typeLabels[type].toLowerCase()} saved yet.</div>
          ) : (
            <div className={styles.list}>
              {items.map(conn => (
                <div key={conn.id} className={styles.connCard}>
                  <div className={styles.connLeft}>
                    <div className={styles.connName}>{conn.name}</div>
                    <div className={styles.connSummary}>{conn.summary}</div>
                    {testResults[conn.id] && (
                      <div className={`${styles.testResult} ${testResults[conn.id].ok ? styles.ok : styles.err}`}>
                        {testResults[conn.id].ok ? '✓' : '✕'} {testResults[conn.id].message}
                      </div>
                    )}
                  </div>
                  <div className={styles.connActions}>
                    <Button size="sm" variant="ghost" onClick={() => handleTest(conn.id)} disabled={testing[conn.id]}>
                      {testing[conn.id] ? 'Testing…' : 'Test'}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setEditing(conn)}>Edit</Button>
                    <Button size="sm" variant="danger" onClick={() => handleDelete(conn.id)}>Delete</Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
