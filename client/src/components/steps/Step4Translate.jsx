import { useState, useEffect } from 'react';
import { useMigration } from '../../store/migrationStore';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Badge';
import { YamlPreview } from '../ui/YamlPreview';
import { translateDeployment, getWarnings } from '../../lib/translators/deployment';
import { translateRoute } from '../../lib/translators/route';
import { translatePVC } from '../../lib/translators/pvc';
import { translateSecret, translateExternalSecret, translateSecretProviderClass } from '../../lib/translators/secret';
import api from '../../lib/api';
import yaml from 'js-yaml';
import styles from './Steps.module.css';

export function Step4Translate({ onNext, onBack }) {
  const { state, update } = useMigration();
  const [translating, setTranslating] = useState(false);
  const [manifests, setManifests] = useState(state.translatedManifests || {});
  const [secretOptions, setSecretOptions] = useState({});   // { secretName: 'include' | 'redact' }
  const [pvcOptions, setPvcOptions] = useState({});         // { pvcName: 'stateful' | 'ephemeral' }
  const [scaleStatus, setScaleStatus] = useState({});       // { workloadName: { replicas, scaled } }
  const [expanded, setExpanded] = useState({});
  const [allWarnings, setAllWarnings] = useState({});
  const connId = state.openshiftConn?.id;
  const ns = state.sourceNamespace;

  useEffect(() => {
    if (Object.keys(manifests).length === 0) generateAll();
  }, []);

  async function generateAll() {
    setTranslating(true);
    const result = {};
    const warnMap = {};

    for (const name of state.selectedWorkloads) {
      const w = state.workloads.find(w => w.name === name);
      if (!w) continue;
      const { files, warnings } = await translateWorkload(w);
      result[name] = files;
      warnMap[name] = warnings;
    }

    setManifests(result);
    setAllWarnings(warnMap);
    update({ translatedManifests: result });
    setTranslating(false);
  }

  async function translateWorkload(w) {
    const files = [];
    const warnings = [];
    const resource = w.resource;

    // Deployment / DeploymentConfig
    resource._targetNamespace = state.targetNamespace;
    const depYaml = translateDeployment(resource);
    files.push({ name: 'deployment.yaml', content: depYaml });
    warnings.push(...getWarnings(resource));

    // Service
    try {
      const svcList = await api.get(`/proxy/openshift/${connId}/api/v1/namespaces/${ns}/services`);
      const svcs = (svcList.data.items || []).filter(s =>
        s.spec?.selector && Object.entries(s.spec.selector).some(([k, v]) =>
          resource.metadata?.labels?.[k] === v || resource.spec?.template?.metadata?.labels?.[k] === v
        )
      );
      svcs.forEach(svc => {
        const cleanSvc = {
          apiVersion: 'v1', kind: 'Service',
          metadata: { name: svc.metadata.name, namespace: state.targetNamespace, labels: svc.metadata.labels || {} },
          spec: { selector: svc.spec.selector, ports: svc.spec.ports, type: svc.spec.type === 'LoadBalancer' ? 'LoadBalancer' : 'ClusterIP' }
        };
        files.push({ name: `service-${svc.metadata.name}.yaml`, content: yaml.dump(cleanSvc, { noRefs: true }) });
      });
    } catch (_) {}

    // Routes → Ingress
    try {
      const routeList = await api.get(`/proxy/openshift/${connId}/apis/route.openshift.io/v1/namespaces/${ns}/routes`);
      const routes = (routeList.data.items || []).filter(r => r.spec?.to?.name === w.name || r.metadata?.labels?.app === w.name);
      routes.forEach(route => {
        route._targetNamespace = state.targetNamespace;
        route._targetNamespace = state.targetNamespace;
        // Use detected IngressClass from pre-flight if available
        const ingressClass = state.preflightResults?.network?.items
          ?.find(i => i.name === 'Ingress controller' && i.status === 'pass')
          ?.message?.match(/available: (.+)$/)?.[1]?.split(', ')?.[0] || null;
        const { yaml: ingYaml, warnings: routeWarns } = translateRoute(route, ingressClass);
        files.push({ name: `ingress-${route.metadata.name}.yaml`, content: ingYaml });
        warnings.push(...routeWarns);
      });
    } catch (_) {}

    // ConfigMaps
    try {
      const podSpec = resource.spec?.template?.spec || {};
      const cmNames = [
        ...(podSpec.volumes || []).filter(v => v.configMap).map(v => v.configMap.name),
        ...(podSpec.containers || []).flatMap(c => (c.envFrom || []).filter(e => e.configMapRef).map(e => e.configMapRef.name))
      ];
      for (const cmName of [...new Set(cmNames)]) {
        const cmResp = await api.get(`/proxy/openshift/${connId}/api/v1/namespaces/${ns}/configmaps/${cmName}`).catch(() => null);
        if (cmResp?.data) {
          const cm = cmResp.data;
          const cleanCM = { apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: cm.metadata.name, namespace: state.targetNamespace }, data: cm.data };
          files.push({ name: `configmap-${cmName}.yaml`, content: yaml.dump(cleanCM, { noRefs: true }) });
        }
      }
    } catch (_) {}

    // Secrets
    try {
      const podSpec = resource.spec?.template?.spec || {};
      const secretNames = [
        ...(podSpec.volumes || []).filter(v => v.secret).map(v => v.secret.secretName),
        ...(podSpec.containers || []).flatMap(c => (c.envFrom || []).filter(e => e.secretRef).map(e => e.secretRef.name))
      ];
      for (const sName of [...new Set(secretNames)]) {
        const secResp = await api.get(`/proxy/openshift/${connId}/api/v1/namespaces/${ns}/secrets/${sName}`).catch(() => null);
        if (secResp?.data) {
          const redact = secretOptions[sName] === 'redact';
          const { yaml: secYaml, warnings: secWarns } = translateSecret(secResp.data, { redact });
          if (secYaml) files.push({ name: `secret-${sName}.yaml`, content: secYaml });
          warnings.push(...secWarns);
        }
      }
      // Check for ExternalSecrets
      const esResp = await api.get(`/proxy/openshift/${connId}/apis/external-secrets.io/v1beta1/namespaces/${ns}/externalsecrets`).catch(() => null);
      if (esResp?.data?.items) {
        esResp.data.items.forEach(es => {
          const { yaml: esYaml, warnings: esWarns } = translateExternalSecret(es);
          files.push({ name: `externalsecret-${es.metadata.name}.yaml`, content: esYaml });
          warnings.push(...esWarns);
        });
      }
      // Check for SecretProviderClass
      const spcResp = await api.get(`/proxy/openshift/${connId}/apis/secrets-store.csi.x-k8s.io/v1/namespaces/${ns}/secretproviderclasses`).catch(() => null);
      if (spcResp?.data?.items) {
        spcResp.data.items.forEach(spc => {
          const { yaml: spcYaml, warnings: spcWarns } = translateSecretProviderClass(spc);
          files.push({ name: `secretproviderclass-${spc.metadata.name}.yaml`, content: spcYaml });
          warnings.push(...spcWarns);
        });
      }
    } catch (_) {}

    // PVCs
    try {
      const podSpec = resource.spec?.template?.spec || {};
      const pvcNames = (podSpec.volumes || []).filter(v => v.persistentVolumeClaim).map(v => v.persistentVolumeClaim.claimName);
      for (const pvcName of pvcNames) {
        const pvcResp = await api.get(`/proxy/openshift/${connId}/api/v1/namespaces/${ns}/persistentvolumeclaims/${pvcName}`).catch(() => null);
        if (!pvcResp?.data) continue;
        const pvc = pvcResp.data;
        const pvName = pvc.spec?.volumeName;
        const pvResp = pvName ? await api.get(`/proxy/openshift/${connId}/api/v1/persistentvolumes/${pvName}`).catch(() => null) : null;
        const stateful = pvcOptions[pvcName] !== 'ephemeral';
        const { pvYaml, pvcYaml, pvPatchYaml, warnings: pvcWarns } = translatePVC(pvc, pvResp?.data, { stateful });
        if (pvYaml) files.push({ name: `pv-${pvcName}.yaml`, content: pvYaml });
        if (pvcYaml) files.push({ name: `pvc-${pvcName}.yaml`, content: pvcYaml });
        if (pvPatchYaml) files.push({ name: `pv-patch-${pvcName}.yaml`, content: pvPatchYaml });
        warnings.push(...pvcWarns);
        // Check scale status for stateful workloads
        if (stateful && resource.spec?.replicas > 0) {
          setScaleStatus(s => ({ ...s, [w.name]: { replicas: resource.spec.replicas, scaled: false } }));
        }
      }
    } catch (_) {}

    // ServiceAccount
    try {
      const saNamd = resource.spec?.template?.spec?.serviceAccountName;
      if (saNamd && saNamd !== 'default') {
        const saResp = await api.get(`/proxy/openshift/${connId}/api/v1/namespaces/${ns}/serviceaccounts/${saNamd}`).catch(() => null);
        if (saResp?.data) {
          const cleanSA = { apiVersion: 'v1', kind: 'ServiceAccount', metadata: { name: saNamd, namespace: state.targetNamespace } };
          files.push({ name: `serviceaccount-${saNamd}.yaml`, content: yaml.dump(cleanSA, { noRefs: true }) });
          warnings.push({ level: 'info', message: `ServiceAccount ${saNamd} created — SCC bindings stripped. Verify workload runs correctly without elevated privileges.` });
        }
      }
    } catch (_) {}

    return { files, warnings };
  }

  async function scaleToZero(workloadName) {
    const w = state.workloads.find(w => w.name === workloadName);
    if (!w) return;
    const kind = w.kind === 'DeploymentConfig' ? 'deploymentconfigs' : 'deployments';
    const apiGroup = w.kind === 'DeploymentConfig' ? 'apis/apps.openshift.io/v1' : 'apis/apps/v1';
    await api.patch(
      `/proxy/openshift/${connId}/${apiGroup}/namespaces/${ns}/${kind}/${workloadName}`,
      { spec: { replicas: 0 } },
      { headers: { 'Content-Type': 'application/merge-patch+json' } }
    );
    setScaleStatus(s => ({ ...s, [workloadName]: { ...s[workloadName], scaled: true } }));
  }

  const workloadsWithStatefulPVCs = Object.entries(scaleStatus);
  const allScaled = workloadsWithStatefulPVCs.every(([, s]) => s.scaled);
  const canProceed = Object.keys(manifests).length > 0 && (workloadsWithStatefulPVCs.length === 0 || allScaled);

  return (
    <div className={styles.stepContent}>
      <div className={styles.stepHeader}>
        <h2 className={styles.stepTitle}>Translate & preview</h2>
        <p className={styles.stepSub}>Review translated manifests, configure secret handling, classify PVCs, and scale stateful source workloads to zero before migrating.</p>
      </div>

      {translating && <div style={{ color: 'var(--color-text-muted)', fontSize: 13 }}>Translating manifests…</div>}

      {workloadsWithStatefulPVCs.length > 0 && (
        <div style={{ background: 'var(--color-warning-subtle)', border: '1px solid var(--color-warning)', borderRadius: 'var(--radius-md)', padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--color-warning)' }}>Stateful workloads — scale to zero required</div>
          <p style={{ fontSize: 12, color: 'var(--color-warning)' }}>These workloads have stateful PVCs using static re-attach. The source must be scaled to zero before migration to prevent dirty mounts.</p>
          {workloadsWithStatefulPVCs.map(([name, s]) => (
            <div key={name} className={styles.scaleGate}>
              <span className={styles.scaleGateText}>{name} — currently {s.replicas} replica{s.replicas !== 1 ? 's' : ''}</span>
              {s.scaled
                ? <Badge variant="success">Scaled to zero ✓</Badge>
                : <Button size="sm" variant="danger" onClick={() => scaleToZero(name)}>Scale to zero</Button>
              }
            </div>
          ))}
        </div>
      )}

      {state.selectedWorkloads.map(name => {
        const files = manifests[name] || [];
        const warns = allWarnings[name] || [];
        const isOpen = expanded[name];

        const secretFiles = files.filter(f => f.name.startsWith('secret-'));
        const pvcFiles = files.filter(f => f.name.startsWith('pvc-'));

        return (
          <div key={name} className={styles.workloadTranslate}>
            <div className={styles.translateHeader} onClick={() => setExpanded(e => ({ ...e, [name]: !e[name] }))}>
              <span className={styles.translateName}>{name}</span>
              <Badge variant="default">{files.length} file{files.length !== 1 ? 's' : ''}</Badge>
              {warns.filter(w => w.level === 'blocked').length > 0 && <Badge variant="danger">Blocked</Badge>}
              {warns.filter(w => w.level === 'warn').length > 0 && <Badge variant="warning">{warns.filter(w => w.level === 'warn').length} warning{warns.filter(w => w.level === 'warn').length !== 1 ? 's' : ''}</Badge>}
              <span style={{ fontSize: 11, color: 'var(--color-text-muted)', marginLeft: 'auto' }}>{isOpen ? '▲' : '▼'}</span>
            </div>
            {isOpen && (
              <div className={styles.translateBody}>
                {warns.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {warns.map((w, i) => (
                      <div key={i} style={{ fontSize: 12, color: w.level === 'blocked' ? 'var(--color-danger)' : w.level === 'warn' ? 'var(--color-warning)' : 'var(--color-text-secondary)', display: 'flex', gap: 6 }}>
                        <span>{w.level === 'blocked' ? '✕' : w.level === 'warn' ? '!' : 'i'}</span>
                        <span>{w.message}</span>
                      </div>
                    ))}
                  </div>
                )}

                {secretFiles.length > 0 && (
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 500, color: 'var(--color-text-secondary)', marginBottom: 6 }}>Secret handling</div>
                    {secretFiles.map(f => {
                      const sName = f.name.replace('secret-', '').replace('.yaml', '');
                      const opt = secretOptions[sName] || 'include';
                      return (
                        <div key={sName} className={styles.secretRow}>
                          <span className={styles.secretName}>{sName}</span>
                          <div className={styles.secretToggle}>
                            <Button size="sm" variant={opt === 'include' ? 'primary' : 'ghost'} onClick={() => { setSecretOptions(o => ({ ...o, [sName]: 'include' })); generateAll(); }}>Include in git</Button>
                            <Button size="sm" variant={opt === 'redact' ? 'danger' : 'ghost'} onClick={() => { setSecretOptions(o => ({ ...o, [sName]: 'redact' })); generateAll(); }}>Redact</Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {pvcFiles.length > 0 && (
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 500, color: 'var(--color-text-secondary)', marginBottom: 6 }}>PVC classification</div>
                    {pvcFiles.map(f => {
                      const pName = f.name.replace('pvc-', '').replace('.yaml', '');
                      const opt = pvcOptions[pName] || 'stateful';
                      return (
                        <div key={pName} className={styles.pvcRow}>
                          <span className={styles.pvcName}>{pName}</span>
                          <div className={styles.secretToggle}>
                            <Button size="sm" variant={opt === 'stateful' ? 'primary' : 'ghost'} onClick={() => { setPvcOptions(o => ({ ...o, [pName]: 'stateful' })); generateAll(); }}>Stateful (re-attach)</Button>
                            <Button size="sm" variant={opt === 'ephemeral' ? 'secondary' : 'ghost'} onClick={() => { setPvcOptions(o => ({ ...o, [pName]: 'ephemeral' })); generateAll(); }}>Ephemeral (new PVC)</Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {files.length > 0 && (
                  <YamlPreview
                    files={files}
                    onFilesChange={updated => {
                      const newManifests = { ...manifests, [name]: updated };
                      setManifests(newManifests);
                      update({ translatedManifests: newManifests });
                    }}
                  />
                )}
              </div>
            )}
          </div>
        );
      })}

      <div className={styles.stepFooter}>
        <Button variant="ghost" onClick={onBack}>← Back</Button>
        <Button variant="secondary" onClick={generateAll} disabled={translating}>Regenerate manifests</Button>
        <Button variant="primary" disabled={!canProceed || translating} onClick={onNext}>
          Continue to Migrate →
        </Button>
      </div>
    </div>
  );
}
