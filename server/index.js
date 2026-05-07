const https = require('https');
const express = require('express');
const path = require('path');
const fs = require('fs');
const selfsigned = require('selfsigned');
const cors = require('cors');

const app = express();
const PORT = parseInt(process.env.PORT || '4550', 10);
const DATA_DIR = process.env.DATA_DIR || '/data';
const CERT_DIR = path.join(DATA_DIR, 'certs');

// Validate required env vars
if (!process.env.ENCRYPTION_KEY || process.env.ENCRYPTION_KEY.length < 32) {
  console.error('ERROR: ENCRYPTION_KEY must be set and at least 32 characters');
  process.exit(1);
}
if (!process.env.JWT_SECRET) {
  console.error('ERROR: JWT_SECRET must be set');
  process.exit(1);
}

app.use(cors({ origin: false }));
app.use(express.json({ limit: '10mb' }));

// Routes
app.use('/api/auth', require('./routes/auth'));
app.use('/api/users', require('./routes/users'));
app.use('/api/connections', require('./routes/connections'));
app.use('/api/migrations', require('./routes/migrations'));

// Proxies
require('./proxy/openshift')(app);
require('./proxy/portainer')(app);
require('./proxy/git')(app);

// Serve built React client
const clientDist = path.join(__dirname, 'client/dist');
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get('*', (req, res) => res.sendFile(path.join(clientDist, 'index.html')));
} else {
  app.get('/', (req, res) => res.json({ status: 'API running — client not built yet' }));
}

// TLS cert resolution
function resolveCerts() {
  fs.mkdirSync(CERT_DIR, { recursive: true });
  const certPath = path.join(CERT_DIR, 'tls.crt');
  const keyPath = path.join(CERT_DIR, 'tls.key');

  if (fs.existsSync(certPath) && fs.existsSync(keyPath)) {
    console.log('Using custom TLS certificates from', CERT_DIR);
    return {
      cert: fs.readFileSync(certPath),
      key: fs.readFileSync(keyPath)
    };
  }

  console.log('No custom certs found — generating self-signed certificate (3 year validity)');
  const attrs = [{ name: 'commonName', value: 'openshift-migrator' }];
  const extensions = [
    { name: 'subjectAltName', altNames: [
      { type: 2, value: 'localhost' },
      { type: 2, value: 'openshift-migrator' }
    ]}
  ];
  const pems = selfsigned.generate(attrs, {
    keySize: 2048,
    days: 1095,
    algorithm: 'sha256',
    extensions
  });

  // Persist self-signed cert so it survives container restarts
  fs.writeFileSync(certPath, pems.cert);
  fs.writeFileSync(keyPath, pems.private);
  console.log('Self-signed certificate generated and saved to', CERT_DIR);

  return { cert: pems.cert, key: pems.private };
}

const tlsOptions = resolveCerts();

https.createServer(tlsOptions, app).listen(PORT, () => {
  console.log(`Portainer Migration Assistant running on https://localhost:${PORT}`);
});
