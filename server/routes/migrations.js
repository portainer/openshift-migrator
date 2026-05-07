const express = require('express');
const { authenticate } = require('../middleware/authenticate');
const { createMigration, getMigrationsByUser, getMigrationById, updateMigrationStatus, addWorkload, updateWorkload, getWorkloadsByMigration } = require('../models/migration');

const router = express.Router();
router.use(authenticate);

router.get('/', (req, res) => {
  const migrations = getMigrationsByUser(req.user.id).map(m => ({
    ...m,
    workloads: getWorkloadsByMigration(m.id)
  }));
  res.json({ migrations });
});

router.get('/:id', (req, res) => {
  const migration = getMigrationById(req.params.id);
  if (!migration || migration.user_id !== req.user.id) return res.status(404).json({ error: 'Not found' });
  res.json({ migration: { ...migration, workloads: getWorkloadsByMigration(migration.id) } });
});

router.post('/', (req, res) => {
  const { name, openshiftConnectionId, gitConnectionId, portainerConnectionId, portainerEnvId, portainerEnvName, gitRepo, gitBranch, sourceNamespace, targetNamespace } = req.body;
  if (!name) return res.status(400).json({ error: 'name required' });
  const migration = createMigration(req.user.id, { name, openshiftConnectionId, gitConnectionId, portainerConnectionId, portainerEnvId, portainerEnvName, gitRepo, gitBranch, sourceNamespace, targetNamespace });
  res.status(201).json({ migration });
});

router.post('/:id/workloads', (req, res) => {
  const migration = getMigrationById(req.params.id);
  if (!migration || migration.user_id !== req.user.id) return res.status(404).json({ error: 'Not found' });
  const { workloadName, workloadType } = req.body;
  const id = addWorkload(migration.id, { workloadName, workloadType });
  res.status(201).json({ id });
});

router.patch('/:id/workloads/:wid', (req, res) => {
  const migration = getMigrationById(req.params.id);
  if (!migration || migration.user_id !== req.user.id) return res.status(404).json({ error: 'Not found' });
  updateWorkload(req.params.wid, req.body);
  res.json({ ok: true });
});

router.patch('/:id/status', (req, res) => {
  const migration = getMigrationById(req.params.id);
  if (!migration || migration.user_id !== req.user.id) return res.status(404).json({ error: 'Not found' });
  updateMigrationStatus(migration.id, req.body.status);
  res.json({ ok: true });
});

router.delete('/:id', (req, res) => {
  const migration = getMigrationById(req.params.id);
  if (!migration || migration.user_id !== req.user.id) return res.status(404).json({ error: 'Not found' });
  const db = require('../db/db');
  db.prepare('DELETE FROM migration_workloads WHERE migration_id = ?').run(migration.id);
  db.prepare('DELETE FROM migrations WHERE id = ?').run(migration.id);
  res.json({ ok: true });
});

module.exports = router;
