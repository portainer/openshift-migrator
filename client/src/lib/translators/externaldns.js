import yaml from 'js-yaml';

export function translateDNSEndpoint(dnsEndpoint) {
  // DNSEndpoint CRs are provider-agnostic and can be carried across as-is
  const out = {
    apiVersion: 'externaldns.k8s.io/v1alpha1',
    kind: 'DNSEndpoint',
    metadata: {
      name: dnsEndpoint.metadata.name,
      namespace: dnsEndpoint.metadata.namespace,
      labels: dnsEndpoint.metadata.labels || {}
    },
    spec: dnsEndpoint.spec
  };
  return {
    yaml: yaml.dump(out, { noRefs: true }),
    warnings: [{ level: 'warn', message: `DNSEndpoint ${dnsEndpoint.metadata.name} requires ExternalDNS operator in target cluster with access to the same DNS provider` }]
  };
}

export function extractExternalDNSAnnotations(resource) {
  const annotations = {};
  for (const [k, v] of Object.entries(resource.metadata?.annotations || {})) {
    if (k.startsWith('external-dns.alpha.kubernetes.io/')) {
      annotations[k] = v;
    }
  }
  return annotations;
}

export function hasExternalDNS(resources) {
  return resources.some(r =>
    r.kind === 'DNSEndpoint' ||
    Object.keys(r.metadata?.annotations || {}).some(k => k.startsWith('external-dns.alpha.kubernetes.io/'))
  );
}
