import yaml from 'js-yaml';

export function translateRoute(route, ingressClassName = null) {
  const warnings = [];
  const name = route.metadata.name;
  const host = route.spec.host;
  const path = route.spec.path || '/';
  const targetPort = route.spec.port?.targetPort;
  const serviceName = route.spec.to?.name;
  const tls = route.spec.tls;

  const ingress = {
    apiVersion: 'networking.k8s.io/v1',
    kind: 'Ingress',
    metadata: {
      name,
      namespace: route.metadata.namespace,
      annotations: buildAnnotations(route, warnings),
      labels: route.metadata.labels || {}
    },
    spec: {}
  };

  if (ingressClassName) {
    ingress.spec.ingressClassName = ingressClassName;
  }

  if (tls) {
    const secretName = tls.termination === 'reencrypt' ? `${name}-tls` : (tls.certificate ? `${name}-tls` : null);
    if (secretName) {
      ingress.spec.tls = [{ hosts: [host], secretName }];
      warnings.push({ level: 'warn', message: `TLS secret "${secretName}" must exist in target namespace before deployment` });
    }
    if (tls.termination === 'passthrough') {
      warnings.push({ level: 'warn', message: 'Route uses TLS passthrough — enable ssl-passthrough on your target Ingress controller and add the appropriate annotation manually' });
    }
    if (tls.termination === 'reencrypt') {
      warnings.push({ level: 'warn', message: 'Route uses TLS re-encrypt — ensure backend service has TLS configured' });
    }
  }

  ingress.spec.rules = [{
    host,
    http: {
      paths: [{
        path,
        pathType: 'Prefix',
        backend: {
          service: {
            name: serviceName,
            port: resolvePort(targetPort)
          }
        }
      }]
    }
  }];

  // Handle wildcard host
  if (host?.startsWith('*')) {
    warnings.push({ level: 'warn', message: 'Wildcard hostname — ensure Ingress controller supports wildcard routing' });
  }

  return { yaml: yaml.dump(ingress, { noRefs: true }), warnings };
}

function buildAnnotations(route, warnings) {
  const annotations = {};
  const routerAnnotations = route.metadata?.annotations || {};

  // Preserve ExternalDNS annotations — these are provider-agnostic
  for (const [k, v] of Object.entries(routerAnnotations)) {
    if (k.startsWith('external-dns.alpha.kubernetes.io/')) {
      annotations[k] = v;
    }
  }

  // Strip all OpenShift/HAProxy-specific annotations and warn about features
  // that need to be reconfigured in the target Ingress controller directly
  const stripped = [];
  for (const k of Object.keys(routerAnnotations)) {
    if (
      k.startsWith('haproxy.router.openshift.io/') ||
      k.startsWith('router.openshift.io/') ||
      k.startsWith('openshift.io/')
    ) {
      stripped.push(k);
    }
  }

  if (stripped.some(k => k.includes('timeout'))) {
    warnings.push({ level: 'info', message: 'Route had timeout annotations — configure equivalent timeout settings in your target Ingress controller' });
  }
  if (stripped.some(k => k.includes('rate-limit'))) {
    warnings.push({ level: 'info', message: 'Route had rate-limit annotations — configure rate limiting in your target Ingress controller' });
  }
  if (stripped.some(k => k.includes('cookie') || k.includes('affinity'))) {
    warnings.push({ level: 'info', message: 'Route had session affinity (cookie) annotations — configure session affinity in your target Ingress controller' });
  }
  if (stripped.some(k => k.includes('balance'))) {
    warnings.push({ level: 'info', message: 'Route had load balancing annotations — configure load balancing algorithm in your target Ingress controller' });
  }
  if (stripped.some(k => k.includes('ip-whitelist') || k.includes('ip-allowlist'))) {
    warnings.push({ level: 'info', message: 'Route had IP allowlist annotations — configure IP allowlisting in your target Ingress controller' });
  }
  if (stripped.length > 0 && !warnings.some(w => w.message.includes('annotations'))) {
    warnings.push({ level: 'info', message: `${stripped.length} OpenShift router annotation(s) stripped — review and reconfigure in target Ingress controller as needed` });
  }

  return annotations;
}

function resolvePort(targetPort) {
  if (!targetPort) return { number: 80 };
  if (typeof targetPort === 'number') return { number: targetPort };
  const num = parseInt(targetPort, 10);
  if (!isNaN(num)) return { number: num };
  return { name: targetPort };
}

export function getRouteWarnings(route) {
  const { warnings } = translateRoute(route);
  return warnings;
}
