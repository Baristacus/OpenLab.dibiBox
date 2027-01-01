import { AppError } from '../errors.ts';
import { seal, unseal } from '../secrets.ts';
import { newId, systemDb, USED_INTERVAL } from '../db/system.ts';
import type { DbRecord } from '../db/databases.ts';

export type Permission = 'ro' | 'rw';

export interface KeyRecord {
	id: string;
	database_id: string;
	label: string;
	key_prefix: string;
	permission: Permission;
	created_at: number;
	last_used_at: number | null;
	revoked_at: number | null;
	/** 원문을 다시 볼 수 있는지. 이 기능 전에 발급한 키는 해시만 있어 볼 수 없다. */
	revealable?: number;
}

export function hashToken(token: string) {
	return new Bun.CryptoHasher('sha256').update(token).digest('hex');
}

export function randomToken() {
	return Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
}

export function listKeys(databaseId: string) {
	return systemDb()
		.query(
			`SELECT id, database_id, label, key_prefix, permission, created_at, last_used_at, revoked_at,
			        key_sealed IS NOT NULL AS revealable
			 FROM api_keys WHERE database_id = $databaseId ORDER BY revoked_at IS NOT NULL, id DESC`
		)
		.all({ databaseId }) as KeyRecord[];
}

/** 폐기하지 않은 키의 수. */
export function countKeys(databaseId: string) {
	const row = systemDb()
		.query('SELECT count(*) AS total FROM api_keys WHERE database_id = $databaseId AND revoked_at IS NULL')
		.get({ databaseId }) as { total: number };
	return row.total;
}

/** 인증에는 해시를 쓰고, 관리 화면에서 다시 보여 줄 암호화 사본을 함께 둔다. */
export function issueKey(databaseId: string, label: string, permission: Permission): string {
	const name = label.trim();
	if (!name || name.length > 60) throw new AppError(400, 'INVALID_LABEL', '키 이름은 1~60자로 입력합니다.');
	if (permission !== 'ro' && permission !== 'rw') throw new AppError(400, 'INVALID_PERMISSION', '권한을 고르세요.');
	const key = `dbx_${permission}_${randomToken()}`;
	systemDb()
		.query(
			`INSERT INTO api_keys (id, database_id, label, key_prefix, key_hash, key_sealed, permission, created_at)
			 VALUES ($id, $databaseId, $label, $prefix, $hash, $sealed, $permission, $now)`
		)
		.run({ id: newId(), databaseId, label: name, prefix: key.slice(0, 12), hash: hashToken(key), sealed: seal(key), permission, now: Date.now() });
	return key;
}

export function revokeKey(databaseId: string, keyId: string): KeyRecord {
	const row = systemDb()
		.query(
			`UPDATE api_keys SET revoked_at = $now, key_sealed = NULL
			 WHERE id = $keyId AND database_id = $databaseId AND revoked_at IS NULL RETURNING *`
		)
		.get({ now: Date.now(), keyId, databaseId }) as KeyRecord | null;
	if (!row) throw new AppError(404, 'KEY_NOT_FOUND', '키를 찾을 수 없거나 이미 폐기되었습니다.');
	return row;
}

/** 폐기하지 않은 키의 원문. 부르기 전에 비밀번호 확인을 거쳐야 한다. */
export function revealKey(databaseId: string, keyId: string) {
	const row = systemDb()
		.query('SELECT key_sealed FROM api_keys WHERE id = $keyId AND database_id = $databaseId AND revoked_at IS NULL')
		.get({ keyId, databaseId }) as { key_sealed: string | null } | null;
	if (!row) throw new AppError(404, 'KEY_NOT_FOUND', '키를 찾을 수 없거나 이미 폐기되었습니다.');
	if (!row.key_sealed) throw new AppError(404, 'KEY_NOT_STORED', '예전에 발급한 키는 다시 볼 수 없습니다. 재발급하면 볼 수 있습니다.');
	return unseal(row.key_sealed);
}

export function reissueKey(databaseId: string, keyId: string): string {
	return systemDb().transaction(() => {
		const old = revokeKey(databaseId, keyId);
		return issueKey(databaseId, old.label, old.permission);
	})();
}

/** 주소의 계정/데이터베이스에 속하고 폐기되지 않은 키만 통과시킨다. */
export function authenticate(header: string | null, account: string, database: string) {
	const denied = new AppError(401, 'UNAUTHORIZED', '키가 없거나 이 데이터베이스에서 쓸 수 없는 키입니다.');
	const token = /^Bearer\s+(dbx_r[ow]_[A-Za-z0-9_-]+)$/i.exec(header ?? '')?.[1];
	if (!token) throw denied;
	const row = systemDb()
		.query(
			`SELECT d.*, k.id AS key_id, k.permission AS permission
			 FROM api_keys k
			 JOIN databases d ON d.id = k.database_id
			 JOIN accounts a ON a.id = d.account_id
			 WHERE k.key_hash = $hash AND k.revoked_at IS NULL AND a.name = $account AND d.name = $database`
		)
		.get({ hash: hashToken(token), account, database }) as
		| (DbRecord & { key_id: string; permission: Permission })
		| null;
	if (!row) throw denied;
	const now = Date.now();
	systemDb()
		.query('UPDATE api_keys SET last_used_at = $now WHERE id = $id AND (last_used_at IS NULL OR last_used_at <= $before)')
		.run({ now, before: now - USED_INTERVAL, id: row.key_id });
	const { key_id: _, permission, ...record } = row;
	return { record: record as DbRecord, permission };
}
