const axios = require('axios');
const https = require('https');
const { getConnectionById } = require('../models/connection');
const { authenticate } = require('../middleware/authenticate');

const httpsAgent = new https.Agent({ rejectUnauthorized: false });

function gitProxy(app) {
  // Commit a set of files to a git repo
  app.post('/proxy/git/:connId/commit', authenticate, async (req, res) => {
    const conn = getConnectionById(req.params.connId, req.user.id);
    if (!conn) return res.status(404).json({ error: 'Connection not found' });

    const { branch, message, files } = req.body;
    // files: [{ path: 'workload-name/deployment.yaml', content: '...' }]

    try {
      const result = await commitFiles(conn.payload, branch, message, files);
      res.json(result);
    } catch (err) {
      res.status(502).json({ error: err.message });
    }
  });

  // Get repo branches
  app.get('/proxy/git/:connId/branches', authenticate, async (req, res) => {
    const conn = getConnectionById(req.params.connId, req.user.id);
    if (!conn) return res.status(404).json({ error: 'Connection not found' });
    try {
      const branches = await getBranches(conn.payload);
      res.json({ branches });
    } catch (err) {
      res.status(502).json({ error: err.message });
    }
  });

  // Ensure a branch exists, create from default if not
  app.post('/proxy/git/:connId/branch', authenticate, async (req, res) => {
    const conn = getConnectionById(req.params.connId, req.user.id);
    if (!conn) return res.status(404).json({ error: 'Connection not found' });
    const { branch } = req.body;
    try {
      const result = await ensureBranch(conn.payload, branch);
      res.json(result);
    } catch (err) {
      res.status(502).json({ error: err.message });
    }
  });
}

async function commitFiles(payload, branch, message, files) {
  const { provider } = payload;
  if (provider === 'github') return commitGitHub(payload, branch, message, files);
  if (provider === 'gitlab') return commitGitLab(payload, branch, message, files);
  return commitGitea(payload, branch, message, files);
}

async function commitGitHub(payload, branch, message, files) {
  const { repo, token } = payload;
  const headers = { Authorization: `token ${token}`, Accept: 'application/vnd.github+json' };
  const base = 'https://api.github.com';

  // Get branch SHA — handle case where branch is new/empty
  let baseSha = null;
  let baseTree = null;
  let parents = [];

  try {
    const refResp = await axios.get(`${base}/repos/${repo}/git/ref/heads/${branch}`, { headers, httpsAgent });
    baseSha = refResp.data.object.sha;
    const treeResp = await axios.get(`${base}/repos/${repo}/git/commits/${baseSha}`, { headers, httpsAgent });
    baseTree = treeResp.data.tree.sha;
    parents = [baseSha];
  } catch (err) {
    // Branch is empty or doesn't exist yet — start with empty tree
    baseSha = null;
    baseTree = null;
    parents = [];
  }

  // Create blobs
  const treeItems = await Promise.all(files.map(async f => {
    const blobResp = await axios.post(`${base}/repos/${repo}/git/blobs`, {
      content: Buffer.from(f.content).toString('base64'), encoding: 'base64'
    }, { headers, httpsAgent });
    return { path: f.path, mode: '100644', type: 'blob', sha: blobResp.data.sha };
  }));

  // Create tree
  const treeBody = baseTree
    ? { base_tree: baseTree, tree: treeItems }
    : { tree: treeItems };
  const newTreeResp = await axios.post(`${base}/repos/${repo}/git/trees`, treeBody, { headers, httpsAgent });

  // Create commit
  const commitResp = await axios.post(`${base}/repos/${repo}/git/commits`, {
    message, tree: newTreeResp.data.sha, parents
  }, { headers, httpsAgent });

  // Update or create ref
  try {
    await axios.patch(`${base}/repos/${repo}/git/refs/heads/${branch}`, {
      sha: commitResp.data.sha, force: true
    }, { headers, httpsAgent });
  } catch (err) {
    // Ref doesn't exist yet — create it
    await axios.post(`${base}/repos/${repo}/git/refs`, {
      ref: `refs/heads/${branch}`, sha: commitResp.data.sha
    }, { headers, httpsAgent });
  }

  return { ok: true, sha: commitResp.data.sha };
}

async function commitGitLab(payload, branch, message, files) {
  const { repo, token, url: baseUrl } = payload;
  const base = baseUrl || 'https://gitlab.com';
  const encoded = encodeURIComponent(repo);
  const headers = { 'PRIVATE-TOKEN': token };

  // Use upsert: GitLab supports 'create' with force which overwrites existing files
  const actions = files.map(f => ({
    action: 'create',
    file_path: f.path,
    content: f.content,
    encoding: 'text',
    force: true
  }));

  const resp = await axios.post(
    `${base}/api/v4/projects/${encoded}/repository/commits`,
    { branch, commit_message: message, actions },
    { headers, httpsAgent }
  );
  return { ok: true, sha: resp.data.id };
}

async function commitGitea(payload, branch, message, files) {
  const { repo, token, url: baseUrl } = payload;
  const base = baseUrl || '';
  const headers = { Authorization: `token ${token}` };

  for (const f of files) {
    const path = encodeURIComponent(f.path);
    let sha;
    try {
      const existing = await axios.get(`${base}/api/v1/repos/${repo}/contents/${f.path}?ref=${branch}`, { headers, httpsAgent });
      sha = existing.data.sha;
    } catch (_) { sha = null; }

    const body = {
      message,
      content: Buffer.from(f.content).toString('base64'),
      branch,
      ...(sha ? { sha } : {})
    };

    const method = sha ? 'put' : 'post';
    await axios[method](`${base}/api/v1/repos/${repo}/contents/${f.path}`, body, { headers, httpsAgent });
  }
  return { ok: true };
}

async function getBranches(payload) {
  const { provider, repo, token, url: baseUrl } = payload;
  const headers = buildHeaders(payload);

  if (provider === 'github') {
    const resp = await axios.get(`https://api.github.com/repos/${repo}/branches`, { headers, httpsAgent });
    return resp.data.map(b => b.name);
  }
  if (provider === 'gitlab') {
    const base = baseUrl || 'https://gitlab.com';
    const encoded = encodeURIComponent(repo);
    const resp = await axios.get(`${base}/api/v4/projects/${encoded}/repository/branches`, { headers, httpsAgent });
    return resp.data.map(b => b.name);
  }
  const base = baseUrl || '';
  const resp = await axios.get(`${base}/api/v1/repos/${repo}/branches`, { headers, httpsAgent });
  return resp.data.map(b => b.name);
}

async function ensureBranch(payload, branch) {
  const { provider, repo, url: baseUrl } = payload;
  const headers = buildHeaders(payload);
  const branches = await getBranches(payload);
  if (branches.includes(branch)) return { ok: true, created: false };

  // Get default branch SHA to branch from
  if (provider === 'github') {
    const repoResp = await axios.get(`https://api.github.com/repos/${repo}`, { headers, httpsAgent });
    const defaultBranch = repoResp.data.default_branch;
    const refResp = await axios.get(`https://api.github.com/repos/${repo}/git/ref/heads/${defaultBranch}`, { headers, httpsAgent });
    await axios.post(`https://api.github.com/repos/${repo}/git/refs`, {
      ref: `refs/heads/${branch}`, sha: refResp.data.object.sha
    }, { headers, httpsAgent });
    return { ok: true, created: true };
  }

  if (provider === 'gitlab') {
    const base = baseUrl || 'https://gitlab.com';
    const encoded = encodeURIComponent(repo);
    const projResp = await axios.get(`${base}/api/v4/projects/${encoded}`, { headers, httpsAgent });
    await axios.post(`${base}/api/v4/projects/${encoded}/repository/branches`, {
      branch, ref: projResp.data.default_branch
    }, { headers, httpsAgent });
    return { ok: true, created: true };
  }

  const base = baseUrl || '';
  const repoResp = await axios.get(`${base}/api/v1/repos/${repo}`, { headers, httpsAgent });
  await axios.post(`${base}/api/v1/repos/${repo}/branches`, {
    new_branch_name: branch, old_branch_name: repoResp.data.default_branch
  }, { headers, httpsAgent });
  return { ok: true, created: true };
}

function buildHeaders(payload) {
  if (payload.provider === 'github') return { Authorization: `token ${payload.token}`, Accept: 'application/vnd.github+json' };
  if (payload.provider === 'gitlab') return { 'PRIVATE-TOKEN': payload.token };
  return { Authorization: `token ${payload.token}` };
}

module.exports = gitProxy;
