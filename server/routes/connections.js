const express = require('express');
const axios = require('axios');
const https = require('https');
const { createConnection, getConnectionsByUser, getConnectionById, deleteConnection, updateConnection } = require('../models/connection');
const { authenticate } = require('../middleware/authenticate');

const router = express.Router();
router.use(authenticate);

const httpsAgent = new https.Agent({ rejectUnauthorized: false });

router.get('/', (req, res) => {
  const type = req.query.type || null;
  const connections = getConnectionsByUser(req.user.id, type).map(c => ({
    id: c.id, type: c.type, name: c.name, created_at: c.created_at,
    summary: buildSummary(c)
  }));
  res.json({ connections });
});

router.get('/:id', (req, res) => {
  const conn = getConnectionById(req.params.id, req.user.id);
  if (!conn) return res.status(404).json({ error: 'Not found' });
  res.json({ connection: { id: conn.id, type: conn.type, name: conn.name, created_at: conn.created_at, payload: conn.payload } });
});

router.post('/', async (req, res) => {
  const { type, name, payload } = req.body;
  if (!type || !name || !payload) return res.status(400).json({ error: 'type, name and payload required' });
  if (!['openshift', 'git', 'portainer'].includes(type)) return res.status(400).json({ error: 'Invalid type' });
  const conn = createConnection(req.user.id, type, name, payload);
  res.status(201).json({ connection: { id: conn.id, type: conn.type, name: conn.name, created_at: conn.created_at, summary: buildSummary(conn) } });
});

router.put('/:id', (req, res) => {
  const { name, payload } = req.body;
  const conn = updateConnection(req.params.id, req.user.id, name, payload);
  if (!conn) return res.status(404).json({ error: 'Not found' });
  res.json({ connection: { id: conn.id, type: conn.type, name: conn.name, created_at: conn.created_at, summary: buildSummary(conn) } });
});

router.delete('/:id', (req, res) => {
  deleteConnection(req.params.id, req.user.id);
  res.json({ ok: true });
});

router.post('/:id/test', async (req, res) => {
  const conn = getConnectionById(req.params.id, req.user.id);
  if (!conn) return res.status(404).json({ error: 'Not found' });
  try {
    const result = await testConnection(conn);
    res.json(result);
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

router.post('/test', async (req, res) => {
  const { type, payload } = req.body;
  if (!type || !payload) return res.status(400).json({ error: 'type and payload required' });
  try {
    const result = await testConnection({ type, payload });
    res.json(result);
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

async function testConnection(conn) {
  const { type, payload } = conn;
  if (type === 'openshift') {
    const resp = await axios.get(`${payload.url}/apis`, {
      headers: { Authorization: `Bearer ${payload.token}` },
      httpsAgent, timeout: 8000
    });
    const version = resp.data?.serverAddressByClientCIDRs?.[0] || 'connected';
    return { ok: true, message: 'OpenShift API reachable' };
  }
  if (type === 'portainer') {
    const resp = await axios.get(`${payload.url}/api/status`, {
      headers: { 'X-API-Key': payload.token },
      httpsAgent, timeout: 8000
    });
    return { ok: true, message: `Portainer ${resp.data?.Version || ''} reachable` };
  }
  if (type === 'git') {
    if (payload.authType === 'pat') {
      const headers = buildGitHeaders(payload);
      const repoApi = buildRepoApiUrl(payload);
      await axios.get(repoApi, { headers, httpsAgent, timeout: 8000 });
      return { ok: true, message: 'Git repository accessible' };
    }
    return { ok: true, message: 'SSH key stored — will verify on first push' };
  }
  throw new Error('Unknown connection type');
}

function buildGitHeaders(payload) {
  if (payload.provider === 'github') return { Authorization: `token ${payload.token}`, Accept: 'application/vnd.github+json' };
  if (payload.provider === 'gitlab') return { 'PRIVATE-TOKEN': payload.token };
  return { Authorization: `Bearer ${payload.token}` };
}

function buildRepoApiUrl(payload) {
  const { provider, url, repo } = payload;
  if (provider === 'github') return `https://api.github.com/repos/${repo}`;
  if (provider === 'gitlab') {
    const base = url || 'https://gitlab.com';
    const encoded = encodeURIComponent(repo);
    return `${base}/api/v4/projects/${encoded}`;
  }
  const base = url || '';
  return `${base}/api/v1/repos/${repo}`;
}

function buildSummary(conn) {
  const p = conn.payload;
  if (conn.type === 'openshift') return p.url;
  if (conn.type === 'portainer') return p.url;
  if (conn.type === 'git') return `${p.provider || 'git'} — ${p.repo}`;
  return '';
}

module.exports = router;
