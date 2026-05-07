const { v4: uuidv4 } = require('uuid');
const db = require('../db/db');

function createMigration(userId, { name, openshiftConnectionId, gitConnectionId, portainerConnectionId, portainerEnvId, portainerEnvName, gitRepo, gitBranch, sourceNamespace, targetNamespace }) {
  const id = uuidv4();
  db.prepare(`
    INSERT INTO migrations (id, user_id, name, openshift_connection_id, git_connection_id, portainer_connection_id, portainer_env_id, portainer_env_name, git_repo, git_branch, source_namespace, target_namespace)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, userId, name, openshiftConnectionId, gitConnectionId, portainerConnectionId, portainerEnvId || null, portainerEnvName || null, gitRepo || null, gitBranch || null, sourceNamespace, targetNamespace);
  return getMigrationById(id);
}

function getMigrationById(id) {
  return db.prepare('SELECT * FROM migrations WHERE id = ?').get(id);
}

function getMigrationsByUser(userId) {
  return db.prepare('SELECT * FROM migrations WHERE user_id = ? ORDER BY created_at DESC').all(userId);
}

function updateMigrationStatus(id, status) {
  const completedAt = ['completed', 'failed', 'partial'].includes(status) ? Math.floor(Date.now() / 1000) : null;
  db.prepare('UPDATE migrations SET status = ?, completed_at = ? WHERE id = ?').run(status, completedAt, id);
}

function addWorkload(migrationId, { workloadName, workloadType }) {
  const id = uuidv4();
  db.prepare(`
    INSERT INTO migration_workloads (id, migration_id, workload_name, workload_type)
    VALUES (?, ?, ?, ?)
  `).run(id, migrationId, workloadName, workloadType);
  return id;
}

function updateWorkload(id, { status, warnings, errors, gitPath, portainerStackId, commitSha }) {
  db.prepare(`
    UPDATE migration_workloads
    SET status = ?, warnings = ?, errors = ?, git_path = ?, portainer_stack_id = ?, commit_sha = ?
    WHERE id = ?
  `).run(
    status,
    warnings ? JSON.stringify(warnings) : null,
    errors ? JSON.stringify(errors) : null,
    gitPath || null,
    portainerStackId || null,
    commitSha || null,
    id
  );
}

function getWorkloadsByMigration(migrationId) {
  const rows = db.prepare('SELECT * FROM migration_workloads WHERE migration_id = ? ORDER BY created_at ASC').all(migrationId);
  return rows.map(r => ({
    ...r,
    warnings: r.warnings ? JSON.parse(r.warnings) : [],
    errors: r.errors ? JSON.parse(r.errors) : [],
    commit_sha: r.commit_sha || null
  }));
}

module.exports = { createMigration, getMigrationById, getMigrationsByUser, updateMigrationStatus, addWorkload, updateWorkload, getWorkloadsByMigration };
