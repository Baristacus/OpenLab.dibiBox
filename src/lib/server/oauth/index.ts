import { AppError } from '../errors.ts';
import { newId, systemDb, USED_INTERVAL } from '../db/system.ts';
import type { DbRecord } from '../db/databases.ts';
import { hashToken, randomToken, type Permission } from '../keys/index.ts';

const CODE_MS = 5 * 60 * 1000;
const ACCESS_MS = 60 * 60 * 1000;
const REFRESH_MS = 30 * 24 * 60 * 60 * 1000;

export interface Grant {
	id: string;
	database_id: string;
	client_id: string;
	client_name: string;
	permission: Permission;
	created_at: number;
	last_used_at: number | null;
}

type Params = Record<string, string | undefined>;

const invalidGrant = () => new AppError(400, 'invalid_grant', '코드나 토큰이 올바르지 않거나 만료되었습니다.');

export const resourceUrl = (origin: string, account: string, database: string) =>
	`${origin}/api/${account}/${database}/mcp`;

export const isAccessToken = (token: string) => token.startsWith('dbo_at_');

/** 사용자가 허용 화면에서 동의하면 한 번만 쓰는 코드를 만든다. */
export function issueCode(input: {
	databaseId: string;
	clientId: string;
	clientName: string;
	redirectUri: string;
	codeChallenge: string;
	permission: Permission;
}) {
	const code = randomToken();
	const db = systemDb();
	db.query('DELETE FROM oauth_codes WHERE expires_at < $before').run({ before: Date.now() - REFRESH_MS });
	db.query(
		`INSERT INTO oauth_codes
		 (code_hash, database_id, client_id, client_name, redirect_uri, code_challenge, permission, expires_at)
		 VALUES ($hash, $databaseId, $clientId, $clientName, $redirectUri, $codeChallenge, $permission, $expires)`
	).run({ hash: hashToken(code), expires: Date.now() + CODE_MS, ...input });
	return code;
}

function issueTokens(grantId: string, permission: Permission) {
	const access = `dbo_at_${randomToken()}`;
	const refresh = `dbo_rt_${randomToken()}`;
	const db = systemDb();
	db.query('DELETE FROM oauth_tokens WHERE expires_at < $now').run({ now: Date.now() });
	const insert = db.query(
		'INSERT INTO oauth_tokens (token_hash, grant_id, kind, expires_at) VALUES ($hash, $grantId, $kind, $expires)'
	);
	insert.run({ hash: hashToken(access), grantId, kind: 'access', expires: Date.now() + ACCESS_MS });
	insert.run({ hash: hashToken(refresh), grantId, kind: 'refresh', expires: Date.now() + REFRESH_MS });
	return {
		access_token: access,
		token_type: 'Bearer',
		expires_in: ACCESS_MS / 1000,
		refresh_token: refresh,
		scope: permission === 'rw' ? 'read write' : 'read'
	};
}

const dropGrant = (id: string) => systemDb().query('DELETE FROM oauth_grants WHERE id = $id').run({ id });

export function exchangeCode(params: Params, origin: string) {
	const { code, client_id, redirect_uri, code_verifier, resource } = params;
	if (!code || !client_id || !redirect_uri || !/^[A-Za-z0-9._~-]{43,128}$/.test(code_verifier ?? ''))
		throw new AppError(400, 'invalid_request', 'code, client_id, redirect_uri, code_verifier가 필요합니다.');
	const db = systemDb();
	const row = db
		.query(
			`SELECT c.*, d.name AS database_name, a.name AS account_name FROM oauth_codes c
			 JOIN databases d ON d.id = c.database_id JOIN accounts a ON a.id = d.account_id
			 WHERE c.code_hash = $hash`
		)
		.get({ hash: hashToken(code) }) as
		| (Omit<Grant, 'id' | 'created_at' | 'last_used_at'> & {
				code_hash: string;
				redirect_uri: string;
				code_challenge: string;
				expires_at: number;
				grant_id: string | null;
				database_name: string;
				account_name: string;
		  })
		| null;
	if (!row) throw invalidGrant();
	// 같은 코드가 두 번 오면 누가 가로챈 것일 수 있어, 이미 내준 연결까지 끊는다.
	if (row.grant_id !== null) {
		dropGrant(row.grant_id);
		throw invalidGrant();
	}
	const challenge = new Bun.CryptoHasher('sha256').update(code_verifier!).digest('base64url');
	if (
		row.expires_at < Date.now() ||
		row.client_id !== client_id ||
		row.redirect_uri !== redirect_uri ||
		row.code_challenge !== challenge
	)
		throw invalidGrant();
	if (resource && resource !== resourceUrl(origin, row.account_name, row.database_name))
		throw new AppError(400, 'invalid_target', '허용한 데이터베이스와 resource가 다릅니다.');

	return db.transaction(() => {
		const grant = db
			.query(
				`INSERT INTO oauth_grants (id, database_id, client_id, client_name, permission, created_at)
				 VALUES ($id, $databaseId, $clientId, $clientName, $permission, $now) RETURNING id`
			)
			.get({
				id: newId(),
				databaseId: row.database_id,
				clientId: row.client_id,
				clientName: row.client_name,
				permission: row.permission,
				now: Date.now()
			}) as { id: string };
		db.query('UPDATE oauth_codes SET grant_id = $grant WHERE code_hash = $hash').run({
			grant: grant.id,
			hash: row.code_hash
		});
		return issueTokens(grant.id, row.permission);
	})();
}

/** 갱신 토큰은 한 번 쓰면 새것으로 바꾼다. */
export function refreshTokens(params: Params) {
	const { refresh_token, client_id } = params;
	if (!refresh_token || !client_id)
		throw new AppError(400, 'invalid_request', 'refresh_token과 client_id가 필요합니다.');
	const hash = hashToken(refresh_token);
	const db = systemDb();
	const row = db
		.query(
			`SELECT t.used_at, t.expires_at, g.id, g.client_id, g.permission FROM oauth_tokens t
			 JOIN oauth_grants g ON g.id = t.grant_id WHERE t.token_hash = $hash AND t.kind = 'refresh'`
		)
		.get({ hash }) as
		| { used_at: number | null; expires_at: number; id: string; client_id: string; permission: Permission }
		| null;
	if (!row || row.client_id !== client_id || row.expires_at < Date.now()) throw invalidGrant();
	// 이미 쓴 갱신 토큰이 다시 오면 유출로 보고 연결을 끊는다.
	if (row.used_at !== null) {
		dropGrant(row.id);
		throw invalidGrant();
	}
	return db.transaction(() => {
		db.query('UPDATE oauth_tokens SET used_at = $now WHERE token_hash = $hash').run({ now: Date.now(), hash });
		return issueTokens(row.id, row.permission);
	})();
}

/** 주소의 계정/데이터베이스에 허용된 액세스 토큰만 통과시킨다. */
export function authenticateToken(token: string, account: string, database: string) {
	const row = systemDb()
		.query(
			`SELECT d.*, g.id AS grant_id, g.permission AS permission FROM oauth_tokens t
			 JOIN oauth_grants g ON g.id = t.grant_id
			 JOIN databases d ON d.id = g.database_id
			 JOIN accounts a ON a.id = d.account_id
			 WHERE t.token_hash = $hash AND t.kind = 'access' AND t.expires_at > $now
			   AND a.name = $account AND d.name = $database`
		)
		.get({ hash: hashToken(token), now: Date.now(), account, database }) as
		| (DbRecord & { grant_id: string; permission: Permission })
		| null;
	if (!row) throw new AppError(401, 'UNAUTHORIZED', '토큰이 만료되었거나 이 데이터베이스에서 쓸 수 없습니다.');
	const now = Date.now();
	systemDb()
		.query('UPDATE oauth_grants SET last_used_at = $now WHERE id = $id AND (last_used_at IS NULL OR last_used_at <= $before)')
		.run({ now, before: now - USED_INTERVAL, id: row.grant_id });
	const { grant_id: _, permission, ...record } = row;
	return { record: record as DbRecord, permission };
}

/** 아직 살아 있는 토큰이 있는 연결만 보여 준다. */
export function listGrants(databaseId: string) {
	return systemDb()
		.query(
			`SELECT * FROM oauth_grants g WHERE database_id = $databaseId
			 AND EXISTS (SELECT 1 FROM oauth_tokens t WHERE t.grant_id = g.id AND t.expires_at > $now)
			 ORDER BY id DESC`
		)
		.all({ databaseId, now: Date.now() }) as Grant[];
}

export function revokeGrant(databaseId: string, grantId: string) {
	const row = systemDb()
		.query('DELETE FROM oauth_grants WHERE id = $grantId AND database_id = $databaseId RETURNING id')
		.get({ grantId, databaseId });
	if (!row) throw new AppError(404, 'GRANT_NOT_FOUND', '이미 끊은 연결입니다.');
}
