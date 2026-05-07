const crypto = require('crypto');
const { v4: uuidv4 } = require('uuid');
const db = require('../db/db');

const ALGORITHM = 'aes-256-gcm';

function getKey() {
  const key = process.env.ENCRYPTION_KEY;
  if (!key || key.length < 32) throw new Error('ENCRYPTION_KEY must be at least 32 characters');
  return Buffer.from(key.slice(0, 32));
}

function encrypt(payload) {
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv(ALGORITHM, getKey(), iv);
  const json = JSON.stringify(payload);
  const encrypted = Buffer.concat([cipher.update(json, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv, tag, encrypted].map(b => b.toString('hex')).join(':');
}

function decrypt(stored) {
  const [ivHex, tagHex, encHex] = stored.split(':');
  const iv = Buffer.from(ivHex, 'hex');
  const tag = Buffer.from(tagHex, 'hex');
  const encrypted = Buffer.from(encHex, 'hex');
  const decipher = crypto.createDecipheriv(ALGORITHM, getKey(), iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  return JSON.parse(decrypted.toString('utf8'));
}

function createConnection(userId, type, name, payload) {
  const id = uuidv4();
  const encrypted_payload = encrypt(payload);
  db.prepare(`
    INSERT INTO connections (id, user_id, type, name, encrypted_payload)
    VALUES (?, ?, ?, ?, ?)
  `).run(id, userId, type, name, encrypted_payload);
  return getConnectionById(id, userId);
}

function getConnectionById(id, userId) {
  const conn = db.prepare('SELECT * FROM connections WHERE id = ? AND user_id = ?').get(id, userId);
  if (!conn) return null;
  return { ...conn, payload: decrypt(conn.encrypted_payload), encrypted_payload: undefined };
}

function getConnectionsByUser(userId, type = null) {
  const query = type
    ? db.prepare('SELECT * FROM connections WHERE user_id = ? AND type = ? ORDER BY created_at ASC')
    : db.prepare('SELECT * FROM connections WHERE user_id = ? ORDER BY created_at ASC');
  const rows = type ? query.all(userId, type) : query.all(userId);
  return rows.map(conn => ({
    id: conn.id,
    user_id: conn.user_id,
    type: conn.type,
    name: conn.name,
    created_at: conn.created_at,
    payload: decrypt(conn.encrypted_payload)
  }));
}

function deleteConnection(id, userId) {
  return db.prepare('DELETE FROM connections WHERE id = ? AND user_id = ?').run(id, userId);
}

function updateConnection(id, userId, name, payload) {
  const encrypted_payload = encrypt(payload);
  db.prepare(`
    UPDATE connections SET name = ?, encrypted_payload = ? WHERE id = ? AND user_id = ?
  `).run(name, encrypted_payload, id, userId);
  return getConnectionById(id, userId);
}

module.exports = { createConnection, getConnectionById, getConnectionsByUser, deleteConnection, updateConnection };
