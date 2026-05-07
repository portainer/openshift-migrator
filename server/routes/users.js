const express = require('express');
const { createUser, getAllUsers, deleteUser, getUserById } = require('../models/user');
const { authenticate, requireAdmin } = require('../middleware/authenticate');

const router = express.Router();

router.use(authenticate, requireAdmin);

router.get('/', (req, res) => {
  res.json({ users: getAllUsers() });
});

router.post('/', (req, res) => {
  const { username, password, role = 'user' } = req.body;
  if (!username || !password) return res.status(400).json({ error: 'Username and password required' });
  if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
  if (!['admin', 'user'].includes(role)) return res.status(400).json({ error: 'Invalid role' });
  try {
    const user = createUser(username, password, role);
    res.status(201).json({ user });
  } catch (err) {
    if (err.message.includes('UNIQUE')) return res.status(409).json({ error: 'Username already exists' });
    throw err;
  }
});

router.delete('/:id', (req, res) => {
  if (req.params.id === req.user.id) return res.status(400).json({ error: 'Cannot delete your own account' });
  deleteUser(req.params.id);
  res.json({ ok: true });
});

module.exports = router;
