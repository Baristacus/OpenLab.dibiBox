import type { Database, SQLQueryBindings } from 'bun:sqlite';

type Row = Record<string, SQLQueryBindings>;

/**
 * 1, 2, 3… 이던 ID를 UUIDv7로 바꾼다. SQLite는 열 타입을 바꿀 수 없어 표를 새로 만들어 옮긴다.
 * ID에는 만든 시각을 넣어, 최신순 정렬이 그대로 유지되게 한다.
 * 키와 토큰의 해시, 패스키 공개키는 그대로라 다시 발급하거나 등록하지 않는다.
 * 외래 키 검사를 끈 채로, 한 트랜잭션 안에서 불러야 한다.
 */
export function migrateToUuid(db: Database) {
	const ids: Record<string, Map<unknown, string>> = {};

	function rebuild(table: string, columns: string, order: string, change: (row: Row) => Row) {
		db.run(`CREATE TABLE new_${table} (${columns})`);
		for (const row of db.query(`SELECT * FROM ${table} ORDER BY ${order}`).all() as Row[]) {
			const next = change(row);
			const names = Object.keys(next);
			db.query(`INSERT INTO new_${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`).run(
				...Object.values(next)
			);
		}
		db.run(`DROP TABLE ${table}`);
		db.run(`ALTER TABLE new_${table} RENAME TO ${table}`);
	}

	/** 표의 행에 새 ID를 붙이고, 다른 표가 참조할 수 있게 예전 ID와 짝을 기억한다. */
	function assign(table: string, row: Row) {
		const id = Bun.randomUUIDv7('hex', Number(row.created_at));
		(ids[table] ??= new Map()).set(row.id, id);
		return id;
	}
	const ref = (table: string, old: unknown) => ids[table]?.get(old) ?? null;

	rebuild(
		'accounts',
		`id TEXT NOT NULL PRIMARY KEY,
		 name TEXT NOT NULL UNIQUE,
		 password_hash TEXT NOT NULL,
		 created_at INTEGER NOT NULL`,
		'created_at, id',
		(row) => ({ ...row, id: assign('accounts', row) })
	);
	rebuild(
		'databases',
		`id TEXT NOT NULL PRIMARY KEY,
		 account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
		 name TEXT NOT NULL,
		 file_path TEXT NOT NULL,
		 size_bytes INTEGER NOT NULL DEFAULT 0,
		 created_at INTEGER NOT NULL,
		 last_used_at INTEGER,
		 UNIQUE (account_id, name)`,
		'created_at, id',
		(row) => ({ ...row, id: assign('databases', row), account_id: ref('accounts', row.account_id) })
	);
	rebuild(
		'api_keys',
		`id TEXT NOT NULL PRIMARY KEY,
		 database_id TEXT NOT NULL REFERENCES databases(id) ON DELETE CASCADE,
		 label TEXT NOT NULL,
		 key_prefix TEXT NOT NULL,
		 key_hash TEXT NOT NULL UNIQUE,
		 permission TEXT NOT NULL CHECK (permission IN ('ro', 'rw')),
		 created_at INTEGER NOT NULL,
		 last_used_at INTEGER,
		 revoked_at INTEGER`,
		'created_at, id',
		(row) => ({ ...row, id: assign('api_keys', row), database_id: ref('databases', row.database_id) })
	);
	rebuild(
		'sessions',
		`token_hash TEXT PRIMARY KEY,
		 account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
		 expires_at INTEGER NOT NULL`,
		'expires_at',
		(row) => ({ ...row, account_id: ref('accounts', row.account_id) })
	);
	rebuild(
		'oauth_grants',
		`id TEXT NOT NULL PRIMARY KEY,
		 database_id TEXT NOT NULL REFERENCES databases(id) ON DELETE CASCADE,
		 client_id TEXT NOT NULL,
		 client_name TEXT NOT NULL,
		 permission TEXT NOT NULL CHECK (permission IN ('ro', 'rw')),
		 created_at INTEGER NOT NULL,
		 last_used_at INTEGER`,
		'created_at, id',
		(row) => ({ ...row, id: assign('oauth_grants', row), database_id: ref('databases', row.database_id) })
	);
	rebuild(
		'oauth_codes',
		`code_hash TEXT PRIMARY KEY,
		 database_id TEXT NOT NULL REFERENCES databases(id) ON DELETE CASCADE,
		 client_id TEXT NOT NULL,
		 client_name TEXT NOT NULL,
		 redirect_uri TEXT NOT NULL,
		 code_challenge TEXT NOT NULL,
		 permission TEXT NOT NULL CHECK (permission IN ('ro', 'rw')),
		 expires_at INTEGER NOT NULL,
		 grant_id TEXT`,
		'expires_at',
		// 이미 쓴 코드는 연결이 사라졌어도 '쓴 코드'로 남아야 다시 쓰지 못한다.
		(row) => ({
			...row,
			database_id: ref('databases', row.database_id),
			grant_id: row.grant_id === null ? null : (ref('oauth_grants', row.grant_id) ?? 'removed')
		})
	);
	rebuild(
		'oauth_tokens',
		`token_hash TEXT PRIMARY KEY,
		 grant_id TEXT NOT NULL REFERENCES oauth_grants(id) ON DELETE CASCADE,
		 kind TEXT NOT NULL CHECK (kind IN ('access', 'refresh')),
		 expires_at INTEGER NOT NULL,
		 used_at INTEGER`,
		'expires_at',
		(row) => ({ ...row, grant_id: ref('oauth_grants', row.grant_id) })
	);
	rebuild(
		'passkeys',
		`id TEXT NOT NULL PRIMARY KEY,
		 account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
		 credential_id TEXT NOT NULL UNIQUE,
		 public_key BLOB NOT NULL,
		 counter INTEGER NOT NULL,
		 transports TEXT NOT NULL,
		 name TEXT NOT NULL,
		 created_at INTEGER NOT NULL,
		 last_used_at INTEGER`,
		'created_at, id',
		(row) => ({ ...row, id: assign('passkeys', row), account_id: ref('accounts', row.account_id) })
	);

	if (db.query('PRAGMA foreign_key_check').all().length) throw new Error('ID를 옮기다 참조가 어긋났습니다.');
}
