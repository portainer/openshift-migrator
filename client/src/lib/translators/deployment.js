import yaml from 'js-yaml';

const OPENSHIFT_ANNOTATIONS = [
  'openshift.io/', 'operator.openshift.io/', 'apps.openshift.io/',
  'image.openshift.io/', 'build.openshift.io/', 'template.openshift.io/'
];

const CICD_LABELS = [
  'argocd.argoproj.io/', 'app.openshift.io/vcs-uri',
  'pipeline.tekton.dev/', 'kustomize.toolkit.fluxcd.io/',
  'helm.sh/chart', 'helm.toolkit.fluxcd.io/'
];

export function isManagedByCICD(resource) {
  const all = { ...resource.metadata?.labels, ...resource.metadata?.annotations };
  for (const key of Object.keys(all || {})) {
    for (const pattern of CICD_LABELS) {
      if (key.startsWith(pattern) || key === pattern) {
        return { managed: true, reason: `Managed by ${pattern.replace(/\/$/, '')}`, key };
      }
    }
  }
  return { managed: false };
}

function stripOpenShiftMeta(obj) {
  if (!obj) return obj;
  const annotations = {};
  for (const [k, v] of Object.entries(obj.metadata?.annotations || {})) {
    if (!OPENSHIFT_ANNOTATIONS.some(p => k.startsWith(p))) annotations[k] = v;
  }
  const labels = {};
  for (const [k, v] of Object.entries(obj.metadata?.labels || {})) {
    if (!CICD_LABELS.some(p => k.startsWith(p))) labels[k] = v;
  }
  return { ...obj, metadata: { ...obj.metadata, annotations, labels, managedFields: undefined, resourceVersion: undefined, uid: undefined, creationTimestamp: undefined } };
}

export function translateDeployment(source) {
  const isDeploymentConfig = source.kind === 'DeploymentConfig';
  const spec = isDeploymentConfig ? convertDCSpec(source.spec) : source.spec;

  const deployment = {
    apiVersion: 'apps/v1',
    kind: 'Deployment',
    metadata: {
      name: source.metadata.name,
      namespace: source._targetNamespace || source.metadata.namespace,
      labels: stripOpenShiftMeta(source).metadata.labels,
      annotations: stripOpenShiftMeta(source).metadata.annotations
    },
    spec: {
      replicas: spec.replicas ?? 1,
      selector: {
        matchLabels: spec.selector?.matchLabels || { app: source.metadata.name }
      },
      template: {
        metadata: {
          labels: spec.template?.metadata?.labels || { app: source.metadata.name }
        },
        spec: sanitizePodSpec(spec.template?.spec || {})
      }
    }
  };

  return yaml.dump(deployment, { noRefs: true });
}

function convertDCSpec(dcSpec) {
  return {
    replicas: dcSpec.replicas,
    selector: { matchLabels: dcSpec.selector },
    template: dcSpec.template
  };
}

function sanitizePodSpec(podSpec) {
  const cleaned = { ...podSpec };

  // Remove OpenShift-specific fields
  delete cleaned.serviceAccountName;
  if (podSpec.serviceAccountName && podSpec.serviceAccountName !== 'default') {
    cleaned.serviceAccountName = podSpec.serviceAccountName;
  }

  // Remove noise fields
  delete cleaned.schedulerName;
  if (cleaned.securityContext && Object.keys(cleaned.securityContext).length === 0) {
    delete cleaned.securityContext;
  } else if (cleaned.securityContext) {
    delete cleaned.securityContext.seLinuxOptions;
  }

  // Sanitize containers
  cleaned.containers = (podSpec.containers || []).map(sanitizeContainer);
  if (podSpec.initContainers) cleaned.initContainers = podSpec.initContainers.map(sanitizeContainer);

  return cleaned;
}

function sanitizeContainer(c) {
  const container = { ...c };

  // Resolve ImageStream references
  if (container.image?.includes('image-registry.openshift-image-registry.svc')) {
    // Flag internally but don't serialise into the manifest
    container._hasImageStreamRef = true;
  }

  // Remove OpenShift-specific env var injection markers
  container.env = (container.env || []).filter(e =>
    !e.name?.startsWith('OPENSHIFT_') && !e.name?.startsWith('KUBERNETES_')
  );

  // Inject placeholder resource requests if not set
  // No limits by default — admin sets limits based on observed usage
  const hasRequests = container.resources?.requests?.cpu || container.resources?.requests?.memory;
  if (!hasRequests) {
    container.resources = {
      requests: {
        cpu: '100m',
        memory: '32Mi'
      }
    };
  }

  // Remove OpenShift-specific / noise fields
  delete container._hasImageStreamRef;
  delete container.terminationMessagePath;
  delete container.terminationMessagePolicy;
  if (container.env && container.env.length === 0) delete container.env;

  return container;
}

export function hasInternalImageStream(deploymentYaml) {
  return deploymentYaml.includes('_imageStreamRef');
}

export function getWarnings(source) {
  const warnings = [];
  const podSpec = source.spec?.template?.spec || {};

  // Check for missing resource requests/limits
  const containers = podSpec.containers || [];
  const hasNoRequests = containers.some(c => !c.resources?.requests?.cpu && !c.resources?.requests?.memory);
  const hasNoLimits = containers.some(c => !c.resources?.limits?.cpu && !c.resources?.limits?.memory);
  if (hasNoRequests) {
    warnings.push({ level: 'info', message: 'No resource requests defined — placeholder values (100m CPU, 32Mi memory) injected. Adjust in the editor before migrating.' });
  }
  if (hasNoLimits) {
    warnings.push({ level: 'info', message: 'No resource limits set — none will be applied in the target cluster. Set limits based on observed usage after migration.' });
  }

  if (source.spec?.triggers?.some(t => t.type === 'ImageChange')) {
    warnings.push({ level: 'warn', message: 'ImageChange trigger detected — image updates will not be automatic in target cluster' });
  }

  (podSpec.containers || []).forEach(c => {
    if (c.image?.includes('image-registry.openshift-image-registry.svc')) {
      warnings.push({ level: 'blocked', message: `Container ${c.name} uses internal ImageStream — push to external registry first` });
    }
  });

  if (podSpec.securityContext?.runAsUser === 0) {
    warnings.push({ level: 'warn', message: 'Container runs as root — may be rejected by PodSecurity admission in target cluster' });
  }

  if (podSpec.serviceAccountName && podSpec.serviceAccountName !== 'default') {
    warnings.push({ level: 'info', message: `ServiceAccount ${podSpec.serviceAccountName} will be created — SCC bindings stripped` });
  }

  return warnings;
}
