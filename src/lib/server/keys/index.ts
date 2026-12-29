import { AppError } from '../errors.ts';
import { newId, systemDb } from '../db/system.ts';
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
			`SELECT id, database_id, label, key_prefix, permission, created_at, last_used_at, revoked_at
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

/** 원문은 여기서 한 번만 돌려주고, 저장은 해시로만 한다. */
export function issueKey(databaseId: string, label: string, permission: Permission): string {
	const name = label.trim();
	if (!name || name.length > 60) throw new AppError(400, 'INVALID_LABEL', '키 이름은 1~60자로 입력합니다.');
	if (permission !== 'ro' && permission !== 'rw') throw new AppError(400, 'INVALID_PERMISSION', '권한을 고르세요.');
	const key = `dbx_${permission}_${randomToken()}`;
	systemDb()
		.query(
			`INSERT INTO api_keys (id, database_id, label, key_prefix, key_hash, permission, created_at)
			 VALUES ($id, $databaseId, $label, $prefix, $hash, $permission, $now)`
		)
		.run({ id: newId(), databaseId, label: name, prefix: key.slice(0, 12), hash: hashToken(key), permission, now: Date.now() });
	return key;
}

export function revokeKey(databaseId: string, keyId: string): KeyRecord {
	const row = systemDb()
		.query(
			`UPDATE api_keys SET revoked_at = $now
			 WHERE id = $keyId AND database_id = $databaseId AND revoked_at IS NULL RETURNING *`
		)
		.get({ now: Date.now(), keyId, databaseId }) as KeyRecord | null;
	if (!row) throw new AppError(404, 'KEY_NOT_FOUND', '키를 찾을 수 없거나 이미 폐기되었습니다.');
	return row;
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
	systemDb().query('UPDATE api_keys SET last_used_at = $now WHERE id = $id').run({ now: Date.now(), id: row.key_id });
	const { key_id: _, permission, ...record } = row;
	return { record: record as DbRecord, permission };
}
