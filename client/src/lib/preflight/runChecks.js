import api from '../api';

export async function runPreflightChecks({ portainerConnId, portainerEnvId, workloads, sourceResources }) {
  const results = {};

  const checks = [
    { key: 'operators',       fn: checkOperators },
    { key: 'storage',         fn: checkStorage },
    { key: 'network',         fn: checkNetwork },
    { key: 'loadbalancer',    fn: checkLoadBalancer },
    { key: 'externaldns',     fn: checkExternalDNS },
    { key: 'podsecurity',     fn: checkPodSecurity },
    { key: 'nodescheduling',  fn: checkNodeScheduling },
    { key: 'quotas',          fn: checkResourceQuotas },
    { key: 'imagepullsecrets', fn: checkImagePullSecrets }
  ];

  for (const { key, fn } of checks) {
    try {
      results[key] = await fn({ portainerConnId, portainerEnvId, workloads, sourceResources });
    } catch (err) {
      results[key] = { status: 'fail', items: [{ status: 'fail', name: key, message: `Check failed: ${err.message}` }] };
    }
  }

  return results;
}

async function queryTargetCluster(portainerConnId, portainerEnvId, path) {
  const r = await api.get(`/proxy/portainer/${portainerConnId}/endpoints/${portainerEnvId}/kubernetes/api/v1${path}`);
  return r.data;
}

async function queryTargetClusterApis(portainerConnId, portainerEnvId, apiPath) {
  const r = await api.get(`/proxy/portainer/${portainerConnId}/endpoints/${portainerEnvId}/kubernetes${apiPath}`);
  return r.data;
}

async function checkOperators({ portainerConnId, portainerEnvId, sourceResources }) {
  const items = [];

  // Check ESO
  const needsESO = sourceResources.some(r => r.kind === 'ExternalSecret' || r.kind === 'SecretStore');
  if (needsESO) {
    try {
      await queryTargetClusterApis(portainerConnId, portainerEnvId, '/apis/external-secrets.io/v1beta1');
      const stores = await queryTargetClusterApis(portainerConnId, portainerEnvId, '/apis/external-secrets.io/v1beta1/clustersecretstores');
      const storeCount = stores.items?.length || 0;
      items.push({ status: storeCount > 0 ? 'pass' : 'warn', name: 'External Secrets Operator', message: storeCount > 0 ? `ESO installed, ${storeCount} ClusterSecretStore(s) found` : 'ESO installed but no ClusterSecretStores configured' });
    } catch {
      items.push({ status: 'fail', name: 'External Secrets Operator', message: 'ESO not installed — ExternalSecret CRD not found in target cluster' });
    }
  }

  // Check CSI Secrets Store
  const needsCSI = sourceResources.some(r => r.kind === 'SecretProviderClass');
  if (needsCSI) {
    try {
      await queryTargetClusterApis(portainerConnId, portainerEnvId, '/apis/secrets-store.csi.x-k8s.io/v1');
      items.push({ status: 'pass', name: 'Secrets Store CSI Driver', message: 'CSI Secrets Store driver installed' });
    } catch {
      items.push({ status: 'fail', name: 'Secrets Store CSI Driver', message: 'Secrets Store CSI driver not installed — SecretProviderClass CRD not found' });
    }
  }

  if (items.length === 0) items.push({ status: 'pass', name: 'Operators', message: 'No operator dependencies detected' });
  return { status: worstStatus(items), items };
}

async function checkStorage({ portainerConnId, portainerEnvId, sourceResources, workloads }) {
  const items = [];
  const pvcs = sourceResources.filter(r => r.kind === 'PersistentVolumeClaim');
  if (pvcs.length === 0) {
    return { status: 'pass', items: [{ status: 'pass', name: 'Storage', message: 'No PVCs in selected workloads' }] };
  }

  try {
    const scList = await queryTargetCluster(portainerConnId, portainerEnvId, '/persistentvolumes');
    const targetSCs = await queryTargetClusterApis(portainerConnId, portainerEnvId, '/apis/storage.k8s.io/v1/storageclasses');
    const targetSCNames = (targetSCs.items || []).map(s => s.metadata.name);

    for (const pvc of pvcs) {
      const sc = pvc.spec.storageClassName;
      if (sc && !targetSCNames.includes(sc)) {
        items.push({ status: 'warn', name: `StorageClass: ${sc}`, message: `StorageClass "${sc}" not found in target cluster — create it or update PVC before deploying` });
      } else if (sc) {
        items.push({ status: 'pass', name: `StorageClass: ${sc}`, message: `StorageClass "${sc}" exists in target cluster` });
      }

      if (pvc.spec.accessModes?.includes('ReadWriteMany')) {
        const targetSC = (targetSCs.items || []).find(s => s.metadata.name === sc);
        const provisioner = targetSC?.provisioner || '';
        const rwxCapable = ['nfs', 'cephfs', 'efs', 'azurefile', 'glusterfs'].some(p => provisioner.includes(p));
        if (!rwxCapable) {
          items.push({ status: 'warn', name: `RWX: ${pvc.metadata.name}`, message: `PVC requires ReadWriteMany — verify provisioner "${provisioner}" supports RWX` });
        }
      }
    }

    // Check CSI driver match
    const sourceCSIDrivers = [...new Set(sourceResources.filter(r => r.kind === 'PersistentVolume').map(pv => pv.spec?.csi?.driver).filter(Boolean))];
    if (sourceCSIDrivers.length > 0) {
      try {
        const targetCSI = await queryTargetClusterApis(portainerConnId, portainerEnvId, '/apis/storage.k8s.io/v1/csidrivers');
        const targetDriverNames = (targetCSI.items || []).map(d => d.metadata.name);
        for (const driver of sourceCSIDrivers) {
          if (targetDriverNames.includes(driver)) {
            items.push({ status: 'pass', name: `CSI Driver: ${driver}`, message: `CSI driver "${driver}" present in target cluster` });
          } else {
            items.push({ status: 'fail', name: `CSI Driver: ${driver}`, message: `CSI driver "${driver}" not found in target cluster — static PV re-attach will fail` });
          }
        }
      } catch {
        items.push({ status: 'warn', name: 'CSI Drivers', message: 'Could not enumerate CSI drivers in target cluster' });
      }
    }
  } catch (err) {
    items.push({ status: 'warn', name: 'Storage', message: `Could not fully check storage: ${err.message}` });
  }

  return { status: worstStatus(items), items };
}

async function checkNetwork({ portainerConnId, portainerEnvId, sourceResources }) {
  const items = [];
  const hasNetPol = sourceResources.some(r => r.kind === 'NetworkPolicy');

  if (hasNetPol) {
    try {
      const nodes = await queryTargetCluster(portainerConnId, portainerEnvId, '/nodes?limit=1');
      const node = nodes.items?.[0];
      const cni = detectCNI(node);
      const enforces = ['calico', 'cilium', 'weave', 'antrea'].some(c => cni.toLowerCase().includes(c));
      items.push({
        status: enforces ? 'pass' : 'warn',
        name: 'NetworkPolicy enforcement',
        message: enforces ? `CNI "${cni}" enforces NetworkPolicy` : `CNI "${cni}" detected — may not enforce NetworkPolicy (Flannel does not). Policies will be created but not enforced.`
      });
    } catch {
      items.push({ status: 'warn', name: 'NetworkPolicy enforcement', message: 'Could not detect CNI — verify target cluster enforces NetworkPolicy' });
    }
  } else {
    items.push({ status: 'pass', name: 'Network', message: 'No NetworkPolicy resources in selected workloads' });
  }

  // Check Ingress controller
  const hasRoutes = sourceResources.some(r => r.kind === 'Route');
  if (hasRoutes) {
    try {
      const ingressClasses = await queryTargetClusterApis(portainerConnId, portainerEnvId, '/apis/networking.k8s.io/v1/ingressclasses');
      const classes = ingressClasses.items || [];
      if (classes.length === 0) {
        items.push({ status: 'fail', name: 'Ingress controller', message: 'No IngressClass found in target cluster — Routes cannot be translated to functional Ingress resources' });
      } else {
        items.push({ status: 'pass', name: 'Ingress controller', message: `${classes.length} IngressClass(es) available: ${classes.map(c => c.metadata.name).join(', ')}` });
      }
    } catch {
      items.push({ status: 'warn', name: 'Ingress controller', message: 'Could not check IngressClass — verify an Ingress controller is installed' });
    }
  }

  return { status: worstStatus(items), items };
}

async function checkLoadBalancer({ portainerConnId, portainerEnvId, sourceResources }) {
  const items = [];
  const lbServices = sourceResources.filter(r => r.kind === 'Service' && r.spec?.type === 'LoadBalancer');

  if (lbServices.length === 0) {
    return { status: 'pass', items: [{ status: 'pass', name: 'Load Balancer', message: 'No LoadBalancer services in selected workloads' }] };
  }

  try {
    // Check for MetalLB
    const crds = await queryTargetClusterApis(portainerConnId, portainerEnvId, '/apis/apiextensions.k8s.io/v1/customresourcedefinitions');
    const crdNames = (crds.items || []).map(c => c.metadata.name);
    const hasMetalLB = crdNames.some(n => n.includes('metallb'));

    // Check for cloud CCM (look for existing LB services that resolved)
    const svcList = await queryTargetCluster(portainerConnId, portainerEnvId, '/services?fieldSelector=spec.type=LoadBalancer&limit=5');
    const resolvedLB = (svcList.items || []).some(s => s.status?.loadBalancer?.ingress?.length > 0);

    if (hasMetalLB) {
      items.push({ status: 'pass', name: 'Load Balancer', message: `MetalLB detected — LoadBalancer services will be provisioned. Verify IP pool has capacity for ${lbServices.length} service(s)` });
    } else if (resolvedLB) {
      items.push({ status: 'pass', name: 'Load Balancer', message: 'Cloud load balancer controller detected (existing LB services have resolved IPs)' });
    } else {
      items.push({ status: 'fail', name: 'Load Balancer', message: `No LB provider detected (no MetalLB, no cloud CCM) — ${lbServices.length} LoadBalancer service(s) will remain in Pending state. Install MetalLB or a cloud controller.` });
    }
  } catch (err) {
    items.push({ status: 'warn', name: 'Load Balancer', message: `Could not verify LB provider: ${err.message}` });
  }

  return { status: worstStatus(items), items };
}

async function checkExternalDNS({ portainerConnId, portainerEnvId, sourceResources }) {
  const items = [];
  const hasDNS = sourceResources.some(r =>
    r.kind === 'DNSEndpoint' ||
    Object.keys(r.metadata?.annotations || {}).some(k => k.startsWith('external-dns.alpha.kubernetes.io/'))
  );

  if (!hasDNS) {
    return { status: 'pass', items: [{ status: 'pass', name: 'ExternalDNS', message: 'No ExternalDNS annotations or DNSEndpoint resources detected' }] };
  }

  try {
    const crds = await queryTargetClusterApis(portainerConnId, portainerEnvId, '/apis/apiextensions.k8s.io/v1/customresourcedefinitions');
    const crdNames = (crds.items || []).map(c => c.metadata.name);
    const hasEDNS = crdNames.some(n => n.includes('externaldns') || n.includes('dnsendpoint'));

    if (!hasEDNS) {
      items.push({ status: 'warn', name: 'ExternalDNS', message: 'ExternalDNS not installed in target cluster — DNS records will not be created automatically. Hostnames will be unreachable until ExternalDNS is configured.' });
    } else {
      // Try to find ExternalDNS deployment and check provider config
      try {
        const deps = await queryTargetClusterApis(portainerConnId, portainerEnvId, '/apis/apps/v1/deployments?labelSelector=app.kubernetes.io%2Fname%3Dexternal-dns');
        const edDep = deps.items?.[0];
        if (edDep) {
          const args = edDep.spec?.template?.spec?.containers?.[0]?.args || [];
          const provider = args.find(a => a.startsWith('--provider='))?.replace('--provider=', '') || 'unknown';
          items.push({ status: 'pass', name: 'ExternalDNS', message: `ExternalDNS installed with provider "${provider}" — verify it has access to the same DNS zones as source` });
        } else {
          items.push({ status: 'pass', name: 'ExternalDNS', message: 'ExternalDNS CRDs present — verify deployment is running and provider matches source' });
        }
      } catch {
        items.push({ status: 'pass', name: 'ExternalDNS', message: 'ExternalDNS CRDs present — verify deployment and provider configuration' });
      }
    }
  } catch (err) {
    items.push({ status: 'warn', name: 'ExternalDNS', message: `Could not check ExternalDNS: ${err.message}` });
  }

  return { status: worstStatus(items), items };
}

async function checkPodSecurity({ portainerConnId, portainerEnvId, sourceResources, workloads }) {
  const items = [];
  try {
    const ns = await queryTargetCluster(portainerConnId, portainerEnvId, `/namespaces`);
    // We check PSA labels on the target namespace
    const targetNS = ns.items?.find(n => n.metadata.name === workloads?.[0]?.targetNamespace);
    const labels = targetNS?.metadata?.labels || {};
    const enforceLevel = labels['pod-security.kubernetes.io/enforce'] || 'none';

    if (enforceLevel === 'restricted') {
      const riskyWorkloads = sourceResources.filter(r =>
        (r.kind === 'Deployment' || r.kind === 'DeploymentConfig') &&
        (r.spec?.template?.spec?.securityContext?.runAsUser === 0 ||
         r.spec?.template?.spec?.containers?.some(c => c.securityContext?.allowPrivilegeEscalation === true))
      );
      if (riskyWorkloads.length > 0) {
        items.push({ status: 'warn', name: 'Pod Security Admission', message: `Target namespace enforces "restricted" policy — ${riskyWorkloads.map(w => w.metadata.name).join(', ')} may be rejected due to privilege settings` });
      } else {
        items.push({ status: 'pass', name: 'Pod Security Admission', message: 'Target namespace enforces "restricted" policy — no privilege violations detected in workloads' });
      }
    } else {
      items.push({ status: 'pass', name: 'Pod Security Admission', message: `Target namespace PSA level: ${enforceLevel || 'not set'}` });
    }
  } catch {
    items.push({ status: 'info', name: 'Pod Security Admission', message: 'Could not check PSA level — verify manually if workloads require elevated privileges' });
  }

  return { status: worstStatus(items), items };
}

async function checkNodeScheduling({ portainerConnId, portainerEnvId, sourceResources }) {
  const items = [];
  const selectorsUsed = [];

  for (const r of sourceResources) {
    const podSpec = r.spec?.template?.spec;
    if (!podSpec) continue;
    if (podSpec.nodeSelector) {
      Object.entries(podSpec.nodeSelector).forEach(([k, v]) => selectorsUsed.push({ workload: r.metadata.name, key: k, value: v }));
    }
  }

  if (selectorsUsed.length === 0) {
    return { status: 'pass', items: [{ status: 'pass', name: 'Node Scheduling', message: 'No nodeSelector constraints in selected workloads' }] };
  }

  try {
    const nodes = await queryTargetCluster(portainerConnId, portainerEnvId, '/nodes');
    const nodeLabels = (nodes.items || []).flatMap(n => Object.entries(n.metadata?.labels || {}).map(([k, v]) => `${k}=${v}`));

    for (const sel of selectorsUsed) {
      const needle = `${sel.key}=${sel.value}`;
      const found = nodeLabels.includes(needle);

      // Strip OpenShift-specific role labels that won't exist in target
      const isOCPSpecific = sel.key.includes('node-role.kubernetes.io/infra') || sel.key.includes('node-role.kubernetes.io/master');

      if (isOCPSpecific) {
        items.push({ status: 'warn', name: `nodeSelector: ${sel.key}`, message: `Workload "${sel.workload}" uses OpenShift-specific node role "${sel.key}" — this label may not exist in target cluster` });
      } else if (!found) {
        items.push({ status: 'warn', name: `nodeSelector: ${sel.key}=${sel.value}`, message: `Workload "${sel.workload}" requires node label "${needle}" — not found on any target node` });
      } else {
        items.push({ status: 'pass', name: `nodeSelector: ${sel.key}`, message: `Label "${needle}" found on target nodes` });
      }
    }
  } catch {
    items.push({ status: 'warn', name: 'Node Scheduling', message: 'Could not check node labels — verify nodeSelector constraints manually' });
  }

  return { status: worstStatus(items), items };
}

async function checkResourceQuotas({ portainerConnId, portainerEnvId, sourceResources, workloads }) {
  const items = [];
  try {
    const targetNS = workloads?.[0]?.targetNamespace;
    if (!targetNS) return { status: 'pass', items: [{ status: 'pass', name: 'Resource Quotas', message: 'No target namespace set yet' }] };

    const quotas = await queryTargetCluster(portainerConnId, portainerEnvId, `/namespaces/${targetNS}/resourcequotas`);
    if (!quotas.items || quotas.items.length === 0) {
      return { status: 'pass', items: [{ status: 'pass', name: 'Resource Quotas', message: 'No ResourceQuotas in target namespace' }] };
    }

    // Check what the quota enforces
    const hard = quotas.items.reduce((acc, q) => ({ ...acc, ...q.spec?.hard }), {});
    const requiresCPULimits = 'limits.cpu' in hard || 'requests.cpu' in hard;
    const requiresMemLimits = 'limits.memory' in hard || 'requests.memory' in hard;

    // Check workloads for missing resource limits
    const workloadsWithoutLimits = [];
    for (const r of sourceResources) {
      if (r.kind !== 'Deployment' && r.kind !== 'DeploymentConfig') continue;
      const containers = r.spec?.template?.spec?.containers || [];
      const hasLimits = containers.every(c => c.resources?.limits?.cpu && c.resources?.limits?.memory);
      const hasRequests = containers.every(c => c.resources?.requests?.cpu && c.resources?.requests?.memory);
      if ((requiresCPULimits || requiresMemLimits) && (!hasLimits || !hasRequests)) {
        workloadsWithoutLimits.push(r.metadata.name);
      }
    }

    if (workloadsWithoutLimits.length > 0) {
      items.push({
        status: 'warn',
        name: 'Resource Quota — missing limits',
        message: `Target namespace enforces resource quotas but these workloads have no CPU/memory limits set: ${workloadsWithoutLimits.join(', ')}. Pods may be forbidden on deploy. Review and set resource limits in the Translate step editor before migrating.`
      });
    } else if (requiresCPULimits || requiresMemLimits) {
      items.push({ status: 'pass', name: 'Resource Quotas', message: `Namespace enforces resource limits — all workloads have limits defined` });
    }

    // Check quota headroom
    const used = quotas.items.reduce((acc, q) => ({ ...acc, ...q.status?.used }), {});
    items.push({ status: 'info', name: 'Resource Quota headroom', message: `Quota hard limits: ${JSON.stringify(hard)} — current usage: ${JSON.stringify(used)}` });

  } catch (err) {
    items.push({ status: 'info', name: 'Resource Quotas', message: `Could not check ResourceQuotas: ${err.message}` });
  }

  return { status: worstStatus(items), items };
}

function detectCNI(node) {
  if (!node) return 'unknown';
  const labels = node.metadata?.labels || {};
  const annotations = node.metadata?.annotations || {};
  const all = { ...labels, ...annotations };
  for (const key of Object.keys(all)) {
    if (key.includes('calico')) return 'Calico';
    if (key.includes('cilium')) return 'Cilium';
    if (key.includes('weave')) return 'Weave';
    if (key.includes('flannel')) return 'Flannel';
    if (key.includes('antrea')) return 'Antrea';
  }
  return 'unknown';
}

async function checkImagePullSecrets({ portainerConnId, portainerEnvId, sourceResources, workloads }) {
  const items = [];
  const PUBLIC_REGISTRIES = ['docker.io', 'registry-1.docker.io', 'gcr.io', 'quay.io', 'ghcr.io', 'registry.k8s.io', 'k8s.gcr.io'];

  try {
    const targetNS = workloads?.[0]?.targetNamespace;
    if (!targetNS) return { status: 'pass', items: [{ status: 'pass', name: 'Image pull secrets', message: 'No target namespace set yet' }] };

    // Collect all private images from selected workloads
    const privateImages = new Set();
    for (const r of sourceResources) {
      const containers = [
        ...(r.spec?.template?.spec?.containers || []),
        ...(r.spec?.template?.spec?.initContainers || [])
      ];
      for (const c of containers) {
        if (!c.image) continue;
        // Skip internal OpenShift registry — already flagged elsewhere
        if (c.image.includes('image-registry.openshift-image-registry.svc')) continue;
        const registry = c.image.split('/')[0];
        const isPublic = PUBLIC_REGISTRIES.some(p => registry === p || !registry.includes('.'));
        if (!isPublic) privateImages.add(registry);
      }
    }

    if (privateImages.size === 0) {
      return { status: 'pass', items: [{ status: 'pass', name: 'Image pull secrets', message: 'All images are from public registries — no pull secrets required' }] };
    }

    // Check target namespace for imagePullSecrets
    const secrets = await queryTargetCluster(portainerConnId, portainerEnvId, `/namespaces/${targetNS}/secrets`);
    const pullSecrets = (secrets.items || []).filter(s =>
      s.type === 'kubernetes.io/dockerconfigjson' || s.type === 'kubernetes.io/dockercfg'
    );

    for (const registry of privateImages) {
      const hasSecret = pullSecrets.some(s => {
        try {
          const data = JSON.parse(atob(s.data?.['.dockerconfigjson'] || ''));
          return Object.keys(data.auths || {}).some(k => k.includes(registry));
        } catch { return false; }
      });

      if (hasSecret) {
        items.push({ status: 'pass', name: `Pull secret: ${registry}`, message: `Image pull secret found for ${registry}` });
      } else {
        items.push({ status: 'warn', name: `Pull secret: ${registry}`, message: `No image pull secret found for private registry "${registry}" in namespace "${targetNS}" — pods will fail to pull images unless a secret is added` });
      }
    }
  } catch (err) {
    items.push({ status: 'info', name: 'Image pull secrets', message: `Could not check pull secrets: ${err.message}` });
  }

  if (items.length === 0) {
    items.push({ status: 'pass', name: 'Image pull secrets', message: 'No private registry images detected' });
  }
  return { status: worstStatus(items), items };
}

function worstStatus(items) {
  if (items.some(i => i.status === 'fail')) return 'fail';
  if (items.some(i => i.status === 'warn')) return 'warn';
  return 'pass';
}
