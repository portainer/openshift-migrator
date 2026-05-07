import yaml from 'js-yaml';

export function translatePVC(pvc, pv, options = {}) {
  const warnings = [];
  const { stateful = true } = options;

  if (!stateful) {
    // Ephemeral — standard dynamic PVC, no PV
    const newPVC = {
      apiVersion: 'v1',
      kind: 'PersistentVolumeClaim',
      metadata: { name: pvc.metadata.name, namespace: pvc.metadata.namespace },
      spec: {
        accessModes: pvc.spec.accessModes,
        storageClassName: pvc.spec.storageClassName,
        resources: pvc.spec.resources
      }
    };
    return { pvYaml: null, pvcYaml: yaml.dump(newPVC, { noRefs: true }), warnings };
  }

  if (!pv) {
    warnings.push({ level: 'blocked', message: `PV for ${pvc.metadata.name} could not be retrieved — cannot generate static re-attach manifests` });
    return { pvYaml: null, pvcYaml: null, warnings };
  }

  // Check for RWX on potentially unsupported StorageClass
  if (pvc.spec.accessModes?.includes('ReadWriteMany')) {
    warnings.push({ level: 'warn', message: `PVC ${pvc.metadata.name} uses ReadWriteMany — verify target CSI driver supports RWX` });
  }

  // Build static PV
  const staticPV = {
    apiVersion: 'v1',
    kind: 'PersistentVolume',
    metadata: {
      name: `${pvc.metadata.name}-static`,
      annotations: {
        'migration.portainer.io/source-pv': pv.metadata.name,
        'migration.portainer.io/source-namespace': pvc.metadata.namespace
      }
    },
    spec: {
      capacity: pv.spec.capacity,
      accessModes: pv.spec.accessModes,
      persistentVolumeReclaimPolicy: 'Retain',
      storageClassName: pv.spec.storageClassName,
      ...buildVolumeSource(pv, warnings)
    }
  };

  // Bind claim reference to prevent dynamic provisioner from claiming it
  staticPV.spec.claimRef = {
    apiVersion: 'v1',
    kind: 'PersistentVolumeClaim',
    name: pvc.metadata.name,
    namespace: pvc.metadata.namespace
  };

  // Build static PVC bound to the specific PV
  const staticPVC = {
    apiVersion: 'v1',
    kind: 'PersistentVolumeClaim',
    metadata: {
      name: pvc.metadata.name,
      namespace: pvc.metadata.namespace,
      annotations: {
        'migration.portainer.io/source-pvc': pvc.metadata.name,
        'migration.portainer.io/migration-type': 'static-reattach'
      }
    },
    spec: {
      accessModes: pvc.spec.accessModes,
      storageClassName: pv.spec.storageClassName,
      volumeName: staticPV.metadata.name,
      resources: pvc.spec.resources
    }
  };

  // Warn if PV is in Released state — claimRef may need clearing
  if (pv.status?.phase === 'Released') {
    warnings.push({
      level: 'warn',
      message: `PV ${pv.metadata.name} is in Released state — claimRef must be cleared before target cluster can bind to it. A patch manifest has been generated.`
    });
  }

  const pvPatchYaml = pv.status?.phase === 'Released' ? generatePVPatch(pv.metadata.name) : null;

  return {
    pvYaml: yaml.dump(staticPV, { noRefs: true }),
    pvcYaml: yaml.dump(staticPVC, { noRefs: true }),
    pvPatchYaml,
    warnings
  };
}

function buildVolumeSource(pv, warnings) {
  const spec = pv.spec;

  if (spec.csi) {
    return { csi: { driver: spec.csi.driver, volumeHandle: spec.csi.volumeHandle, fsType: spec.csi.fsType, volumeAttributes: spec.csi.volumeAttributes } };
  }
  if (spec.nfs) {
    return { nfs: spec.nfs };
  }
  if (spec.rbd) {
    warnings.push({ level: 'warn', message: 'Ceph RBD volume — ensure Ceph cluster and rbd-provisioner are available in target cluster' });
    return { rbd: spec.rbd };
  }
  if (spec.cephfs) {
    warnings.push({ level: 'warn', message: 'CephFS volume — ensure Ceph cluster is accessible from target cluster' });
    return { cephfs: spec.cephfs };
  }
  if (spec.awsElasticBlockStore) {
    warnings.push({ level: 'warn', message: 'EBS volume — ensure target cluster is in same AWS region/account and volume is detached from source first' });
    return { awsElasticBlockStore: spec.awsElasticBlockStore };
  }
  if (spec.gcePersistentDisk) {
    warnings.push({ level: 'warn', message: 'GCE Persistent Disk — ensure target cluster is in same GCP project/zone' });
    return { gcePersistentDisk: spec.gcePersistentDisk };
  }
  if (spec.azureDisk) {
    warnings.push({ level: 'warn', message: 'Azure Disk — ensure target cluster is in same subscription/resource group' });
    return { azureDisk: spec.azureDisk };
  }
  if (spec.hostPath) {
    warnings.push({ level: 'warn', message: 'hostPath volume — path must exist on target nodes' });
    return { hostPath: spec.hostPath };
  }

  warnings.push({ level: 'warn', message: `Unknown volume source type for PV ${pv.metadata.name} — manual configuration required` });
  return {};
}

function generatePVPatch(pvName) {
  const patch = {
    apiVersion: 'v1',
    kind: 'PersistentVolume',
    metadata: { name: pvName },
    spec: { claimRef: null }
  };
  return `# Apply this patch to the SOURCE cluster to clear the claimRef on Released PV\n# kubectl patch pv ${pvName} --type=merge -p '{"spec":{"claimRef":null}}'\n` + yaml.dump(patch, { noRefs: true });
}

export function getPVCStatefulWarnings(pvc) {
  const warnings = [];
  if (pvc.spec.accessModes?.includes('ReadWriteMany')) {
    warnings.push({ level: 'warn', message: 'ReadWriteMany access mode — verify target StorageClass supports RWX' });
  }
  return warnings;
}
