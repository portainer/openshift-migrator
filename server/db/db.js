const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const DATA_DIR = process.env.DATA_DIR || '/data';
const DB_DIR = path.join(DATA_DIR, 'db');
const DB_PATH = path.join(DB_DIR, 'migrator.db');

fs.mkdirSync(DB_DIR, { recursive: true });

const db = new Database(DB_PATH);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// Migrate existing DB — add columns if missing
try { db.exec("ALTER TABLE migrations ADD COLUMN portainer_env_id TEXT"); } catch (_) {}
try { db.exec("ALTER TABLE migrations ADD COLUMN portainer_env_name TEXT"); } catch (_) {}
try { db.exec("ALTER TABLE migrations ADD COLUMN git_repo TEXT"); } catch (_) {}
try { db.exec("ALTER TABLE migrations ADD COLUMN git_branch TEXT"); } catch (_) {}
try { db.exec("ALTER TABLE migration_workloads ADD COLUMN commit_sha TEXT"); } catch (_) {}
try { db.exec("ALTER TABLE users ADD COLUMN theme TEXT NOT NULL DEFAULT 'dark'"); } catch (_) {}

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user',
    theme TEXT NOT NULL DEFAULT 'dark',
    created_at INTEGER NOT NULL DEFAULT (strftime('%s','now'))
  );

  CREATE TABLE IF NOT EXISTS connections (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    type TEXT NOT NULL,
    name TEXT NOT NULL,
    encrypted_payload TEXT NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (strftime('%s','now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS migrations (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'in_progress',
    openshift_connection_id TEXT,
    git_connection_id TEXT,
    portainer_connection_id TEXT,
    portainer_env_id TEXT,
    portainer_env_name TEXT,
    git_repo TEXT,
    git_branch TEXT,
    source_namespace TEXT,
    target_namespace TEXT,
    created_at INTEGER NOT NULL DEFAULT (strftime('%s','now')),
    completed_at INTEGER,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS migration_workloads (
    id TEXT PRIMARY KEY,
    migration_id TEXT NOT NULL,
    workload_name TEXT NOT NULL,
    workload_type TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    warnings TEXT,
    errors TEXT,
    git_path TEXT,
    portainer_stack_id TEXT,
    created_at INTEGER NOT NULL DEFAULT (strftime('%s','now')),
    FOREIGN KEY (migration_id) REFERENCES migrations(id) ON DELETE CASCADE
  );
`);

module.exports = db;
