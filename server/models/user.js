const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');
const db = require('../db/db');

const SALT_ROUNDS = 12;

function createUser(username, password, role = 'user') {
  const hash = bcrypt.hashSync(password, SALT_ROUNDS);
  const id = uuidv4();
  db.prepare(`
    INSERT INTO users (id, username, password_hash, role)
    VALUES (?, ?, ?, ?)
  `).run(id, username, hash, role);
  return getUserById(id);
}

function verifyUser(username, password) {
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (!user) return null;
  if (!bcrypt.compareSync(password, user.password_hash)) return null;
  return sanitize(user);
}

function getUserById(id) {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  return user ? sanitize(user) : null;
}

function getAllUsers() {
  return db.prepare('SELECT * FROM users ORDER BY created_at ASC').all().map(sanitize);
}

function deleteUser(id) {
  return db.prepare('DELETE FROM users WHERE id = ?').run(id);
}

function userCount() {
  return db.prepare('SELECT COUNT(*) as count FROM users').get().count;
}

function sanitize(user) {
  const { password_hash, ...safe } = user;
  return safe;
}

function updateTheme(id, theme) {
  db.prepare("UPDATE users SET theme = ? WHERE id = ?").run(theme, id);
  return getUserById(id);
}

module.exports = { createUser, verifyUser, getUserById, getAllUsers, deleteUser, userCount, updateTheme };
