import { Database } from 'bun:sqlite';
import { chmodSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { migrateToUuid } from './uuid-migration.ts';

/**
 * 마지막 사용 시각과 DB 크기를 다시 쓰기까지의 간격. 화면에 보이는 값이라 조금 늦어도 된다.
 * 요청마다 쓰면 저장할 때마다 디스크 동기화를 기다려, 읽기 요청까지 느려진다.
 * 조건에 맞는 행이 없는 UPDATE는 아무것도 쓰지 않는다.
 */
export const USED_INTERVAL = 60_000;

export function dataDir() {
	return resolve(process.env.DIBIBOX_DATA_DIR || 'data');
}

// 표 구조를 바꿀 때는 기존 항목을 고치지 말고 뒤에 더한다.
export const MIGRATIONS: (string | ((db: Database) => void))[] = [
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
	`,
	migrateToUuid,
	`
	CREATE TABLE storage_connections (
		account_id TEXT NOT NULL PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
		s3_endpoint TEXT NOT NULL,
		region TEXT NOT NULL,
		admin_url TEXT NOT NULL,
		admin_token TEXT NOT NULL,
		created_at INTEGER NOT NULL
	);
	`,
	`
	CREATE TABLE local_buckets (
		id TEXT NOT NULL PRIMARY KEY,
		account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
		name TEXT NOT NULL UNIQUE,
		max_size INTEGER,
		max_objects INTEGER,
		created_at INTEGER NOT NULL
	);
	CREATE TABLE local_objects (
		bucket_id TEXT NOT NULL REFERENCES local_buckets(id) ON DELETE CASCADE,
		key TEXT NOT NULL,
		file TEXT NOT NULL,
		size INTEGER NOT NULL,
		etag TEXT NOT NULL,
		headers TEXT NOT NULL,
		modified_at INTEGER NOT NULL,
		PRIMARY KEY (bucket_id, key)
	) WITHOUT ROWID;
	CREATE TABLE local_keys (
		id TEXT NOT NULL PRIMARY KEY,
		bucket_id TEXT NOT NULL REFERENCES local_buckets(id) ON DELETE CASCADE,
		name TEXT NOT NULL,
		secret TEXT NOT NULL,
		write INTEGER NOT NULL,
		created_at INTEGER NOT NULL
	);
	CREATE TABLE local_uploads (
		id TEXT NOT NULL PRIMARY KEY,
		bucket_id TEXT NOT NULL REFERENCES local_buckets(id) ON DELETE CASCADE,
		key TEXT NOT NULL,
		headers TEXT NOT NULL,
		created_at INTEGER NOT NULL
	);
	CREATE TABLE local_parts (
		upload_id TEXT NOT NULL REFERENCES local_uploads(id) ON DELETE CASCADE,
		number INTEGER NOT NULL,
		file TEXT NOT NULL,
		size INTEGER NOT NULL,
		etag TEXT NOT NULL,
		PRIMARY KEY (upload_id, number)
	);
	`,
	'ALTER TABLE local_buckets ADD COLUMN public INTEGER NOT NULL DEFAULT 0;',
	// 버킷 이름을 서버 전체가 아니라 계정마다 하나로 바꾼다. 외래 키를 끈 상태라 딸린 행은 남는다.
	`
	CREATE TABLE local_buckets_new (
		id TEXT NOT NULL PRIMARY KEY,
		account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
		name TEXT NOT NULL,
		max_size INTEGER,
		max_objects INTEGER,
		created_at INTEGER NOT NULL,
		public INTEGER NOT NULL DEFAULT 0,
		UNIQUE (account_id, name)
	);
	INSERT INTO local_buckets_new SELECT id, account_id, name, max_size, max_objects, created_at, public FROM local_buckets;
	DROP TABLE local_buckets;
	ALTER TABLE local_buckets_new RENAME TO local_buckets;
	`,
	// Garage 버킷의 파일을 화면에서 다룰 때 쓰는 키(암호화해 둔다).
	'ALTER TABLE storage_connections ADD COLUMN file_key TEXT;',
	// 관리 화면에서 다시 볼 수 있게 API 키 원문을 암호화해 둔다. 인증은 해시로 한다. 전에 발급한 키는 비어 있다.
	'ALTER TABLE api_keys ADD COLUMN key_sealed TEXT;',
	// 데이터베이스 종류. 'vault'는 암호 DB다.
	"ALTER TABLE databases ADD COLUMN kind TEXT NOT NULL DEFAULT 'normal' CHECK (kind IN ('normal', 'vault'));",
	// OIDC 로그인 연결. 전에 만든 passkeys 표는 더 쓰지 않지만 지우지 않는다.
	`
	CREATE TABLE oidc_links (
		account_id TEXT NOT NULL PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
		issuer TEXT NOT NULL,
		client_id TEXT NOT NULL,
		client_secret TEXT NOT NULL,
		subject TEXT NOT NULL,
		user_name TEXT NOT NULL,
		created_at INTEGER NOT NULL,
		last_used_at INTEGER
	);
	`
];

/** system.db의 새 행에 붙이는 ID(UUIDv7). 만든 순서대로 정렬된다. */
export const newId = () => Bun.randomUUIDv7();

let cached: { dir: string; db: Database } | undefined;

/** 백업에서 복구하며 파일을 바꿀 때 닫는다. 다음에 쓸 때 다시 연다. */
export function closeSystemDb() {
	cached?.db.close();
	cached = undefined;
}

export function systemDb(): Database {
	const dir = dataDir();
	if (cached?.dir === dir) return cached.db;
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	const db = new Database(join(dir, 'system.db'), { create: true, strict: true });
	// 비밀번호와 키의 해시가 들어 있다. 데이터 폴더가 열려 있어도 서버의 다른 사용자가 읽지 못하게 한다.
	// 보조 파일(-wal, -shm)은 이 파일의 권한을 따르므로 WAL을 켜기 전에 정한다.
	chmodSync(join(dir, 'system.db'), 0o600);
	db.run('PRAGMA journal_mode = WAL');
	// 표를 새로 만드는 마이그레이션이 참조하는 행까지 지우지 않게, 끝난 뒤에 켠다.
	db.run('PRAGMA foreign_keys = OFF');
	const { user_version } = db.query('PRAGMA user_version').get() as { user_version: number };
	for (let v = user_version; v < MIGRATIONS.length; v++) {
		db.transaction(() => {
			const step = MIGRATIONS[v];
			if (typeof step === 'string') db.run(step);
			else step(db);
			db.run(`PRAGMA user_version = ${v + 1}`);
		})();
	}
	db.run('PRAGMA foreign_keys = ON');
	// 전에 만든 데이터베이스 파일의 권한도 좁힌다.
	for (const { file_path } of db.query('SELECT file_path FROM databases').all() as { file_path: string }[])
		for (const suffix of ['', '-wal', '-shm'])
			try {
				chmodSync(join(dir, file_path + suffix), 0o600);
			} catch {
				// 없는 파일은 지나간다.
			}
	cached = { dir, db };
	return db;
}
