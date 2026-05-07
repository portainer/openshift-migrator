const express = require('express');
const jwt = require('jsonwebtoken');
const { verifyUser, createUser, userCount } = require('../models/user');
const { authenticate } = require('../middleware/authenticate');

const router = express.Router();
const TOKEN_EXPIRY = process.env.SESSION_DURATION || '8h';

router.post('/login', (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) return res.status(400).json({ error: 'Username and password required' });
  const user = verifyUser(username, password);
  if (!user) return res.status(401).json({ error: 'Invalid credentials' });
  const token = jwt.sign({ sub: user.id, role: user.role }, process.env.JWT_SECRET, { expiresIn: TOKEN_EXPIRY });
  res.json({ token, user });
});

router.post('/logout', authenticate, (req, res) => {
  res.json({ ok: true });
});

router.get('/me', authenticate, (req, res) => {
  res.json({ user: req.user });
});

// Bootstrap: only available when zero users exist
router.post('/bootstrap', (req, res) => {
  if (userCount() > 0) return res.status(403).json({ error: 'Already initialised' });
  const { username, password } = req.body;
  if (!username || !password) return res.status(400).json({ error: 'Username and password required' });
  if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
  const user = createUser(username, password, 'admin');
  const token = jwt.sign({ sub: user.id, role: user.role }, process.env.JWT_SECRET, { expiresIn: TOKEN_EXPIRY });
  res.json({ token, user });
});

router.get('/bootstrap/needed', (req, res) => {
  res.json({ needed: userCount() === 0 });
});

module.exports = router;

router.patch('/theme', authenticate, (req, res) => {
  const { theme } = req.body;
  if (!['light', 'dark'].includes(theme)) return res.status(400).json({ error: 'Invalid theme' });
  const { updateTheme } = require('../models/user');
  const user = updateTheme(req.user.id, theme);
  res.json({ user });
});
