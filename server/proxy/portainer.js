const axios = require('axios');
const https = require('https');
const { getConnectionById } = require('../models/connection');
const { authenticate } = require('../middleware/authenticate');

const httpsAgent = new https.Agent({ rejectUnauthorized: false });

function portainerProxy(app) {
  app.use('/proxy/portainer/:connId', authenticate, async (req, res) => {
    const conn = getConnectionById(req.params.connId, req.user.id);
    if (!conn) return res.status(404).json({ error: 'Connection not found' });

    const prefix = `/proxy/portainer/${req.params.connId}`;
    const remotePath = '/api' + req.originalUrl.slice(prefix.length).split('?')[0];
    const url = `${conn.payload.url}${remotePath}`;

    try {
      const response = await axios({
        method: req.method,
        url,
        params: req.query,
        data: req.body && Object.keys(req.body).length ? req.body : undefined,
        headers: {
          'X-API-Key': conn.payload.token,
          'Content-Type': 'application/json'
        },
        httpsAgent,
        timeout: 120000,
        validateStatus: () => true
      });
      res.status(response.status).json(response.data);
    } catch (err) {
      res.status(502).json({ error: err.message });
    }
  });
}

module.exports = portainerProxy;
