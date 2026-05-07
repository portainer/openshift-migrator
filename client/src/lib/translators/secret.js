import yaml from 'js-yaml';

export function detectSecretType(namespace, resources) {
  const secretTypes = [];

  // Check for ExternalSecret CRs
  const externalSecrets = resources.filter(r => r.kind === 'ExternalSecret');
  if (externalSecrets.length > 0) {
    secretTypes.push({ type: 'eso', resources: externalSecrets });
  }

  // Check for SecretProviderClass CRs
  const spcs = resources.filter(r => r.kind === 'SecretProviderClass');
  if (spcs.length > 0) {
    secretTypes.push({ type: 'csi', resources: spcs });
  }

  // Native K8s secrets
  const nativeSecrets = resources.filter(r => r.kind === 'Secret');
  if (nativeSecrets.length > 0) {
    secretTypes.push({ type: 'native', resources: nativeSecrets });
  }

  return secretTypes;
}

export function translateSecret(secret, options = {}) {
  const { redact = false } = options;
  const warnings = [];

  if (secret.type === 'kubernetes.io/service-account-token') {
    warnings.push({ level: 'info', message: `Secret ${secret.metadata.name} is a service account token — will be auto-generated in target cluster, not migrated` });
    return { yaml: null, warnings };
  }

  const out = {
    apiVersion: 'v1',
    kind: 'Secret',
    metadata: {
      name: secret.metadata.name,
      namespace: secret.metadata.namespace,
      labels: secret.metadata.labels || {},
      annotations: filterAnnotations(secret.metadata.annotations || {})
    },
    type: secret.type || 'Opaque'
  };

  if (redact) {
    out.data = Object.fromEntries(
      Object.keys(secret.data || {}).map(k => [k, '<REDACTED - set manually>'])
    );
    out.stringData = undefined;
    warnings.push({ level: 'warn', message: `Secret ${secret.metadata.name} has been redacted — values must be set manually in target cluster` });
  } else {
    out.data = secret.data || {};
    warnings.push({ level: 'warn', message: `Secret ${secret.metadata.name} contains base64-encoded values committed to git — ensure repo access is appropriately restricted` });
  }

  return { yaml: yaml.dump(out, { noRefs: true }), warnings };
}

export function translateExternalSecret(es) {
  const warnings = [
    { level: 'warn', message: `ExternalSecret ${es.metadata.name} requires External Secrets Operator installed in target cluster` },
    { level: 'warn', message: `SecretStore "${es.spec?.secretStoreRef?.name}" must be configured in target namespace with access to the same backend` }
  ];
  return { yaml: yaml.dump(sanitizeMeta(es), { noRefs: true }), warnings };
}

export function translateSecretProviderClass(spc) {
  const warnings = [
    { level: 'warn', message: `SecretProviderClass ${spc.metadata.name} requires Secrets Store CSI driver installed in target cluster` },
    { level: 'warn', message: `CSI provider "${spc.spec?.provider}" must be configured in target cluster with access to the same secrets backend` }
  ];
  return { yaml: yaml.dump(sanitizeMeta(spc), { noRefs: true }), warnings };
}

function sanitizeMeta(resource) {
  return {
    ...resource,
    metadata: {
      name: resource.metadata.name,
      namespace: resource.metadata.namespace,
      labels: resource.metadata.labels || {},
      annotations: filterAnnotations(resource.metadata.annotations || {})
    }
  };
}

function filterAnnotations(annotations) {
  const filtered = {};
  for (const [k, v] of Object.entries(annotations)) {
    if (!k.startsWith('kubectl.kubernetes.io/') && !k.startsWith('openshift.io/')) {
      filtered[k] = v;
    }
  }
  return filtered;
}
