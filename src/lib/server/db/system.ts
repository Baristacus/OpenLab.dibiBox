import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

export function dataDir() {
	return resolve(process.env.DIBIBOX_DATA_DIR || 'data');
}

// 표 구조를 바꿀 때는 기존 항목을 고치지 말고 뒤에 더한다.
const MIGRATIONS = [
	`
	CREATE TABLE accounts (
		id INTEGER PRIMARY KEY,
		name TEXT NOT NULL UNIQUE,
		password_hash TEXT NOT NULL,
		created_at INTEGER NOT NULL
	);
	CREATE TABLE databases (
		id INTEGER PRIMARY KEY,
		account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
		name TEXT NOT NULL,
		file_path TEXT NOT NULL,
		size_bytes INTEGER NOT NULL DEFAULT 0,
		created_at INTEGER NOT NULL,
		last_used_at INTEGER,
		UNIQUE (account_id, name)
	);
	CREATE TABLE api_keys (
		id INTEGER PRIMARY KEY,
		database_id INTEGER NOT NULL REFERENCES databases(id) ON DELETE CASCADE,
		label TEXT NOT NULL,
		key_prefix TEXT NOT NULL,
		key_hash TEXT NOT NULL UNIQUE,
		permission TEXT NOT NULL CHECK (permission IN ('ro', 'rw')),
		created_at INTEGER NOT NULL,
		last_used_at INTEGER,
		revoked_at INTEGER
	);
	CREATE TABLE sessions (
		token_hash TEXT PRIMARY KEY,
		account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
		expires_at INTEGER NOT NULL
	);
	`,
	`
	CREATE TABLE oauth_clients (
		id TEXT PRIMARY KEY,
		name TEXT NOT NULL,
		redirect_uris TEXT NOT NULL,
		created_at INTEGER NOT NULL
	);
	CREATE TABLE oauth_grants (
		id INTEGER PRIMARY KEY,
		database_id INTEGER NOT NULL REFERENCES databases(id) ON DELETE CASCADE,
		client_id TEXT NOT NULL,
		client_name TEXT NOT NULL,
		permission TEXT NOT NULL CHECK (permission IN ('ro', 'rw')),
		created_at INTEGER NOT NULL,
		last_used_at INTEGER
	);
	CREATE TABLE oauth_codes (
		code_hash TEXT PRIMARY KEY,
		database_id INTEGER NOT NULL REFERENCES databases(id) ON DELETE CASCADE,
		client_id TEXT NOT NULL,
		client_name TEXT NOT NULL,
		redirect_uri TEXT NOT NULL,
		code_challenge TEXT NOT NULL,
		permission TEXT NOT NULL CHECK (permission IN ('ro', 'rw')),
		expires_at INTEGER NOT NULL,
		grant_id INTEGER
	);
	CREATE TABLE oauth_tokens (
		token_hash TEXT PRIMARY KEY,
		grant_id INTEGER NOT NULL REFERENCES oauth_grants(id) ON DELETE CASCADE,
		kind TEXT NOT NULL CHECK (kind IN ('access', 'refresh')),
		expires_at INTEGER NOT NULL,
		used_at INTEGER
	);
	`,
	`
	CREATE TABLE passkeys (
		id INTEGER PRIMARY KEY,
		account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
		credential_id TEXT NOT NULL UNIQUE,
		public_key BLOB NOT NULL,
		counter INTEGER NOT NULL,
		transports TEXT NOT NULL,
		name TEXT NOT NULL,
		created_at INTEGER NOT NULL,
		last_used_at INTEGER
	);
	`
];

let cached: { dir: string; db: Database } | undefined;

export function systemDb(): Database {
	const dir = dataDir();
	if (cached?.dir === dir) return cached.db;
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	const db = new Database(join(dir, 'system.db'), { create: true, strict: true });
	db.run('PRAGMA journal_mode = WAL');
	db.run('PRAGMA foreign_keys = ON');
	const { user_version } = db.query('PRAGMA user_version').get() as { user_version: number };
	for (let v = user_version; v < MIGRATIONS.length; v++) {
		db.transaction(() => {
			db.run(MIGRATIONS[v]);
			db.run(`PRAGMA user_version = ${v + 1}`);
		})();
	}
	cached = { dir, db };
	return db;
}
