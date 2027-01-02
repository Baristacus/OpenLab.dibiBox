import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Database } from 'bun:sqlite';
import { app } from './app.ts';
import { closeSystemDb, systemDb } from '../db/system.ts';
import { backupDatabase, createDatabase, createVaultDatabase, deleteDatabase, filePath, restoreDatabase, type DbRecord } from '../db/databases.ts';
import { issueKey } from '../keys/index.ts';
import { createBackup, restoreBackup } from '../backup.ts';
import { deleteUser, findUser, masterKeys, revealMasterKey, userCount, recoverMaster, allowStructure, changeTables } from '../vault/admin.ts';
import { asAppError } from '../vault/limit.ts';
import { vaultRunner } from '../vault/runner.ts';
import { readAuthorization } from '../oauth/authorize.ts';
import { registerClient } from '../oauth/clients.ts';

const dir = mkdtempSync(join(tmpdir(), 'dibibox-vault-api-'));
process.env.DIBIBOX_DATA_DIR = dir;
const account = { id: '1', name: 'tester' };
let record: DbRecord;
let rw = '';
let ro = '';
let token = '';
let userKey = '';
let recoveryKey = '';

beforeAll(async () => {
	systemDb().run("INSERT INTO accounts (id, name, password_hash, created_at) VALUES ('1', 'tester', 'x', 0)");
	const made = await createVaultDatabase(account, 'book', [{ name: 'entries', columns: { memo: 'TEXT', amount: 'INTEGER' } }], 'owner', 'owner-pass1');
	record = made.record;
	rw = issueKey(record.id, 'site', 'rw');
	ro = issueKey(record.id, 'reader', 'ro');
	const plain = createDatabase(account, 'plain');
	issueKey(plain.id, 'x', 'rw');
});
afterAll(() => {
	closeSystemDb();
	rmSync(dir, { recursive: true, force: true });
});

interface Options {
	method?: string;
	body?: unknown;
	user?: string;
	database?: string;
}
async function call(path: string, key: string, { method, body, user, database = 'book' }: Options = {}) {
	const response = await app.handle(
		new Request(`http://localhost/api/tester/${database}/${path}`, {
			method: method ?? (body === undefined ? 'GET' : 'POST'),
			headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', ...(user && { 'x-dibibox-user': user }) },
			body: body === undefined ? undefined : JSON.stringify(body)
		})
	);
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : null };
}

/** MCP용 키는 MCP 연결로만 확인한다. */
async function viaMcp(key: string, sql: string, database = 'book', name = 'query') {
	const response = await app.handle(
		new Request(`http://localhost/api/tester/${database}/mcp`, {
			method: 'POST',
			headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
			body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: { sql } } })
		})
	);
	const result = ((await response.json()) as any).result;
	const text: string = result?.content[0].text ?? '';
	return { status: response.status, isError: Boolean(result?.isError), rows: result && !result.isError ? JSON.parse(text).rows : undefined };
}

const insert = { sql: 'INSERT INTO entries (memo, amount) VALUES ($memo, $amount)', params: { memo: '점심', amount: 9000 } };
const select = { sql: 'SELECT memo, amount FROM entries' };

describe('암호 DB HTTP API', () => {
	test('가입, 로그인, 쓰기와 읽기', async () => {
		const joined = await call('auth/signup', rw, { body: { login: 'mina', password: 'mina-pass1' } });
		expect(joined.status).toBe(200);
		recoveryKey = joined.body.recoveryKey;
		token = (await call('auth/login', rw, { body: { login: 'mina', password: 'mina-pass1' } })).body.token;
		expect(token).toStartWith('dbxs_');
		expect((await call('exec', rw, { user: token, body: insert })).body.changes).toBe(1);
		const found = await call('query', rw, { user: token, body: select });
		expect(found.body.rows).toEqual([['점심', 9000]]);
	});

	test('DB 키만으로는 데이터를 열 수 없다', async () => {
		expect((await call('query', rw, { body: select })).body.error.code).toBe('LOGIN_REQUIRED');
		expect((await call('query', rw, { user: 'dbxs_no.no', body: select })).status).toBe(401);
		expect((await call('query', 'dbx_rw_wrong', { user: token, body: select })).status).toBe(401);
	});

	test('/query는 읽기만, 읽기 DB 키는 쓰지 못한다', async () => {
		expect((await call('query', rw, { user: token, body: insert })).body.error.code).toBe('WRITE_NOT_ALLOWED');
		expect((await call('exec', ro, { user: token, body: insert })).body.error.code).toBe('READ_ONLY_KEY');
		expect((await call('auth/signup', ro, { body: { login: 'x', password: 'xxxx-pass1' } })).status).toBe(403);
	});

	test('MCP용 키는 MCP에서만 쓰고, 읽기 전용 키는 쓰지 못한다', async () => {
		const made = await call('auth/keys', rw, { user: token, body: { password: 'mina-pass1', label: '내 도구', write: false } });
		userKey = made.body.key;
		expect(userKey).toStartWith('dbxk_');
		expect((await viaMcp(userKey, select.sql)).rows).toEqual([['점심', 9000]]);
		expect((await viaMcp(userKey, "DELETE FROM entries", 'book', 'execute')).rows).toBeUndefined();
		// HTTP API는 MCP용 키를 받지 않는다. API 키와 함께 보내도 마찬가지다.
		for (const [path, body] of [['query', select], ['exec', insert], ['batch', { statements: [select] }], ['schema', undefined]] as const) {
			expect((await call(path, userKey, { body })).body.error.code).toBe('USER_KEY_MCP_ONLY');
			expect((await call(path, rw, { user: userKey, body })).body.error.code).toBe('USER_KEY_MCP_ONLY');
		}
		expect((await call('auth/signup', userKey, { body: { login: 'y', password: 'yyyy-pass1' } })).status).toBe(401);
		expect((await call('auth/keys', rw, { user: token })).body.keys).toMatchObject([{ label: '내 도구', write: false }]);
		expect((await call(`auth/keys/${made.body.id}`, rw, { method: 'DELETE', user: token })).body.ok).toBe(true);
		expect((await viaMcp(userKey, select.sql)).status).toBe(401);
	});

	test('일반 DB의 방식으로는 암호 DB를 열 수 없다', async () => {
		for (const [path, body] of [
			['migrate', { sql: 'DROP TABLE _users' }],
			['openapi.json', undefined]
		] as const) {
			const refused = await call(path, rw, { body });
			expect([path, refused.body.error?.code]).toEqual([path, 'VAULT_DATABASE']);
		}
		// 내부 테이블은 사용자 SQL로도 닿지 않는다.
		expect((await call('query', rw, { user: token, body: { sql: 'SELECT * FROM _users' } })).status).toBe(400);
		expect((await call('auth/login', 'dbx_rw_wrong', { database: 'plain', body: { login: 'a', password: 'b' } })).status).toBe(401);
	});

	test('비밀번호를 5번 틀리면 잠깐 막고, 다른 아이디는 그대로다', async () => {
		const wrong = { body: { login: 'Owner', password: 'wrong-pass1' } };
		for (let i = 0; i < 5; i++) expect((await call('auth/login', rw, wrong)).status).toBe(401);
		expect((await call('auth/login', rw, { body: { login: 'owner', password: 'owner-pass1' } })).status).toBe(429);
		expect((await call('auth/login', rw, { body: { login: 'mina', password: 'mina-pass1' } })).status).toBe(200);
		for (let i = 0; i < 5; i++)
			expect((await call('auth/keys', rw, { user: token, body: { password: 'wrong-pass1' } })).status).toBe(401);
		expect((await call('auth/keys', rw, { user: token, body: { password: 'mina-pass1' } })).status).toBe(429);
	});

	test('복구, 로그아웃, 탈퇴', async () => {
		const next = await call('auth/recover', rw, { body: { login: 'mina', recoveryKey, newPassword: 'mina-pass2' } });
		expect(next.status).toBe(200);
		expect((await call('query', rw, { user: token, body: select })).status).toBe(401);
		token = (await call('auth/login', rw, { body: { login: 'mina', password: 'mina-pass2' } })).body.token;
		const other = (await call('auth/login', rw, { body: { login: 'mina', password: 'mina-pass2' } })).body.token;
		expect((await call('auth/logout', rw, { method: 'POST', user: other })).body.ok).toBe(true);
		expect((await call('query', rw, { user: other, body: select })).status).toBe(401);
		expect((await call('auth/recovery-key', rw, { user: token, body: { password: 'mina-pass2' } })).body.recoveryKey).toBeString();
	});

	test('DB 하나를 내려받아 복원하면 로그인은 끊기고 데이터는 남는다', async () => {
		const copy = backupDatabase(record);
		await restoreDatabase(record, copy);
		expect((await call('query', rw, { user: token, body: select })).status).toBe(401);
		token = (await call('auth/login', rw, { body: { login: 'mina', password: 'mina-pass2' } })).body.token;
		expect((await call('query', rw, { user: token, body: select })).body.rows).toEqual([['점심', 9000]]);
		const plain = createDatabase(account, 'other');
		await expect(restoreDatabase(record, backupDatabase(plain))).rejects.toThrow('SQLite 백업 파일');
	});

	test('전체 백업으로 되돌려도 같다', async () => {
		const name = await createBackup();
		await call('exec', rw, { user: token, body: insert });
		await restoreBackup(name);
		expect((await call('query', rw, { user: token, body: select })).status).toBe(401);
		token = (await call('auth/login', rw, { body: { login: 'mina', password: 'mina-pass2' } })).body.token;
		expect((await call('query', rw, { user: token, body: select })).body.rows).toHaveLength(1);
		expect((await call('auth/withdraw', rw, { user: token, body: { password: 'mina-pass2' } })).body.ok).toBe(true);
		expect((await call('query', rw, { user: token, body: select })).status).toBe(401);
	}, 30_000);

	test('지우면 파일도 없어진다', async () => {
		const path = filePath(record);
		await deleteDatabase('1', 'book');
		for (const suffix of ['', '-wal', '-shm']) expect(await Bun.file(path + suffix).exists()).toBe(false);
	});
});

describe('관리자의 사용자 삭제', () => {
	test('아이디로 지우면 데이터와 키가 함께 지워지고 다른 사용자는 그대로다', async () => {
		const { record } = await createVaultDatabase(account, 'people', [{ name: 'notes', columns: { body: 'TEXT' } }], 'owner', 'owner-pass1');
		const dbKey = issueKey(record.id, 'app', 'rw');
		const send = (path: string, body: unknown, user?: string) => call(path, dbKey, { database: 'people', user, body });
		const join = async (login: string) => {
			await send('auth/signup', { login, password: 'join-pass1' });
			const token = (await send('auth/login', { login, password: 'join-pass1' })).body.token;
			await send('exec', { sql: 'INSERT INTO notes (body) VALUES ($b)', params: { b: login } }, token);
			return token;
		};
		const gone = await join('Leaver');
		const stays = await join('stayer');

		// 사용자 수와, 삭제하기 전에 확인할 정보. 마스터 계정은 세지 않는다.
		expect(await userCount(record)).toBe(2);
		const info = await findUser(record, 'Leaver');
		expect(info).toMatchObject({ login: 'Leaver', rows: 1 });
		expect(Math.abs(Date.now() - info.createdAt)).toBeLessThan(60_000);
		await expect(findUser(record, 'nobody')).rejects.toThrow('사용자가 없습니다');

		await expect(deleteUser(record, 'nobody')).rejects.toThrow('사용자가 없습니다');
		// 아이디는 대소문자를 구분하지 않는다.
		await deleteUser(record, 'leaver');

		const read = { sql: 'SELECT body FROM notes' };
		expect((await send('query', read, gone)).status).toBe(401);
		expect((await send('auth/login', { login: 'leaver', password: 'join-pass1' })).status).toBe(401);
		expect((await send('query', read, stays)).body.rows).toEqual([['stayer']]);
		await expect(deleteUser(record, 'leaver')).rejects.toThrow('사용자가 없습니다');
		expect(await userCount(record)).toBe(1);
	});

	test('마스터 계정은 관리자도 본인도 지울 수 없고, 표시가 없던 DB는 첫 계정이 마스터가 된다', async () => {
		const { record } = await createVaultDatabase(account, 'owned', [], 'owner', 'owner-pass1');
		const dbKey = issueKey(record.id, 'app', 'rw');
		const send = (path: string, body: unknown, user?: string) => call(path, dbKey, { database: 'owned', user, body });
		const refused = async () => {
			await expect(deleteUser(record, 'owner')).rejects.toThrow('마스터 계정은 지울 수 없습니다');
			const token = (await send('auth/login', { login: 'owner', password: 'owner-pass1' })).body.token;
			const res = await send('auth/withdraw', { password: 'owner-pass1' }, token);
			expect([res.status, res.body.error.code]).toEqual([403, 'MASTER_ACCOUNT']);
		};

		expect(await findUser(record, 'owner')).toMatchObject({ master: true });
		expect(await userCount(record)).toBe(0);
		await refused();

		// 이전 버전이 만든 DB에는 마스터 표시가 없다.
		await send('auth/signup', { login: 'later', password: 'later-pass1' });
		const file = new Database(filePath(record));
		file.run("DELETE FROM _meta WHERE key = 'master'");
		file.close();
		expect(await findUser(record, 'later')).toMatchObject({ master: false });
		expect(await userCount(record)).toBe(1);
		await refused();
	});

	test('암호 DB의 요청은 예상 못 한 오류도 출력하지 않는다', async () => {
		const { record } = await createVaultDatabase(account, 'silent', [], 'owner', 'owner-pass1');
		const dbKey = issueKey(record.id, 'app', 'rw');
		const printed = spyOn(console, 'error').mockImplementation(() => {});
		const broken = spyOn(vaultRunner, 'call').mockImplementation(() => Promise.reject(new Error('비밀 값이 섞인 오류')));
		try {
			for (const path of ['auth/login', 'auth/signup']) {
				const res = await call(path, dbKey, { database: 'silent', body: { login: 'owner', password: 'owner-pass1' } });
				expect(res.status).toBe(500);
				expect(JSON.stringify(res.body)).not.toContain('비밀');
			}
			expect(printed).not.toHaveBeenCalled();
		} finally {
			broken.mockRestore();
			printed.mockRestore();
		}
	});

	test('예상 못 한 오류는 내용을 버려 출력하는 곳까지 가지 않는다', async () => {
		const failed = asAppError(() => Promise.reject(new Error('비밀 값이 섞인 오류')));
		await expect(failed).rejects.toMatchObject({ status: 500, code: 'INTERNAL_ERROR', message: '서버에서 오류가 났습니다.' });
	});
});

describe('관리 화면의 MCP용 키', () => {
	async function issueMemberKey(record: { id: string }) {
		const dbKey = issueKey(record.id, 'member-app', 'rw');
		const login = await call('auth/login', dbKey, { database: 'keys', body: { login: 'other', password: 'other-pass1' } });
		const { token } = login.body;
		const made = await call('auth/keys', dbKey, { database: 'keys', user: token, body: { password: 'other-pass1' } });
		return made.body.key as string;
	}

	test('마스터 계정만 발급, 재발급, 폐기한다', async () => {
		const { record } = await createVaultDatabase(account, 'keys', [{ name: 'notes', columns: { body: 'TEXT' } }], 'owner', 'owner-pass1');
		// 이전 버전이 만든 DB에는 마지막 사용 시각의 열이 없다.
		const file = new Database(filePath(record));
		file.run('ALTER TABLE _api_keys DROP COLUMN last_used_at');
		file.close();

		const owner = (change: Parameters<typeof masterKeys>[3]) => masterKeys(record, 'owner', 'owner-pass1', change);
		const issued = await owner({ intent: 'issue', label: '노트북', write: false });
		const [item] = issued.userKeys;
		expect(item).toMatchObject({ label: '노트북', write: false, lastUsedAt: null });

		// 마스터가 아닌 계정은 비밀번호가 맞아도 다루지 못한다.
		const dbKey = issueKey(record.id, 'app', 'rw');
		await call('auth/signup', dbKey, { database: 'keys', body: { login: 'other', password: 'other-pass1' } });
		await expect(masterKeys(record, 'other', 'other-pass1', { intent: 'list' })).rejects.toThrow('마스터 계정');
		await expect(masterKeys(record, 'owner', 'wrong-pass1', { intent: 'list' })).rejects.toThrow();

		const select = { database: 'keys', body: { sql: 'SELECT body FROM notes' } };
		expect((await viaMcp(issued.userKey!, select.body.sql, 'keys')).status).toBe(200);
		const [used] = (await owner({ intent: 'list' })).userKeys;
		expect(Math.abs(Date.now() - used.lastUsedAt!)).toBeLessThan(60_000);

		// 마스터의 키만 다시 볼 수 있고, 볼 때마다 마스터를 확인한다.
		expect(await revealMasterKey(record, 'owner', 'owner-pass1', item.id)).toBe(issued.userKey!);
		await expect(revealMasterKey(record, 'other', 'other-pass1', item.id)).rejects.toThrow('마스터 계정');
		await expect(revealMasterKey(record, 'owner', 'wrong-pass1', item.id)).rejects.toThrow();
		const member = await issueMemberKey(record);
		const stored = new Database(filePath(record), { readonly: true });
		expect(stored.query('SELECT count(*) AS n FROM _api_keys WHERE sealed IS NOT NULL').get()).toEqual({ n: 1 });
		expect(JSON.stringify(stored.query('SELECT * FROM _api_keys').all())).not.toContain(member.split('.')[1]);
		stored.close();

		const renewed = await owner({ intent: 'reissue', id: item.id });
		expect(await revealMasterKey(record, 'owner', 'owner-pass1', renewed.userKeys[0].id)).toBe(renewed.userKey!);
		expect((await viaMcp(issued.userKey!, select.body.sql, 'keys')).status).toBe(401);
		expect((await viaMcp(renewed.userKey!, select.body.sql, 'keys')).status).toBe(200);
		expect(renewed.userKeys).toMatchObject([{ label: '노트북', write: false }]);

		expect((await owner({ intent: 'revoke', id: renewed.userKeys[0].id })).userKeys).toEqual([]);
		expect((await viaMcp(renewed.userKey!, select.body.sql, 'keys')).status).toBe(401);
		await expect(owner({ intent: 'revoke', id: item.id })).rejects.toThrow('키를 찾을 수 없습니다');
	});
});

describe('API로 구조 더하기', () => {
	test('켠 DB에 읽기 및 쓰기 키로 없는 것만 만들고, 다시 보내도 같다', async () => {
		const { record } = await createVaultDatabase(account, 'shape', [], 'owner', 'owner-pass1');
		const dbKey = issueKey(record.id, 'site', 'rw');
		const apply = (tables: object, dryRun = false, key = dbKey) => call('structure', key, { database: 'shape', body: { tables, dryRun } });
		const v1 = {
			items: { columns: { name: 'text  not null', code: 'TEXT UNIQUE' }, links: { group_id: 'groups' } },
			groups: { columns: { title: 'TEXT' } }
		};

		expect((await apply(v1)).body.error.code).toBe('STRUCTURE_DISABLED');
		await allowStructure(record, true);
		expect((await apply(v1, false, issueKey(record.id, 'reader', 'ro'))).body.error.code).toBe('READ_ONLY_KEY');
		const preview = await apply(v1, true);
		expect([preview.body.applied, preview.body.changes.length]).toEqual([false, 3]);
		expect((await call('schema', dbKey, { database: 'shape' })).body.tables).toEqual([]);

		expect((await apply(v1)).body.applied).toBe(true);
		expect((await apply(v1)).body).toMatchObject({ applied: false, changes: [] });
		const now = (await call('structure', dbKey, { database: 'shape' })).body;
		expect(now.tables.items).toEqual({ columns: { name: 'TEXT NOT NULL', code: 'TEXT UNIQUE' }, links: { group_id: 'groups' } });
		expect(now.history).toHaveLength(1);

		// 덜 선언한 파일은 남는 것을 둔다. 있는 테이블에는 열을 더한다.
		expect((await apply({ items: { columns: { memo: "TEXT NOT NULL DEFAULT ''" } } })).body.changes).toHaveLength(1);
		const session = (await call('auth/login', dbKey, { database: 'shape', body: { login: 'owner', password: 'owner-pass1' } })).body.token;
		const added = await call('exec', dbKey, { database: 'shape', user: session, body: { sql: "INSERT INTO items (name) VALUES ('a') RETURNING memo" } });
		expect(added.body.rows).toEqual([['']]);

		for (const [tables, code] of [
			[{ items: { columns: { name: 'TEXT' } } }, 'STRUCTURE_CONFLICT'],
			[{ Items: { columns: {} } }, 'STRUCTURE_CONFLICT'],
			[{ items: { columns: { x: 'TEXT, y TEXT' } } }, 'INVALID_SCHEMA'],
			[{ items: { columns: { x: 'TEXT CHECK (0)' } } }, 'INVALID_SCHEMA'],
			[{ items: { columns: { x: 'TEXT NOT NULL' } } }, 'INVALID_SCHEMA'],
			[{ items: { columns: { x: 'TEXT UNIQUE' } } }, 'INVALID_SCHEMA'],
			[{ items: { renamedFrom: 'old' } }, 'INVALID_SCHEMA'],
			[{ other: { links: { a: 'nowhere' } } }, 'INVALID_SCHEMA'],
			[Object.fromEntries(Array.from({ length: 99 }, (_, i) => [`t${i}`, {}])), 'INVALID_SCHEMA']
		] as const) {
			expect((await apply(tables)).body.error?.code).toBe(code);
		}

		expect((await apply({ items: { columns: { name: 'TEXT' } } })).status).toBe(409);

		// 관리 화면에서 지운 것은 옛 파일로도 다시 만들지 않는다.
		await changeTables(record, JSON.stringify({ op: 'dropTable', table: 'items' }));
		expect((await apply(v1)).body).toMatchObject({ applied: false, skipped: ['items'] });
		expect((await apply({ tags: { links: { item_id: 'items' } } })).body).toMatchObject({ applied: true, skipped: ['tags.item_id'] });
	});
});

describe('거절하는 문장', () => {
	test('쓰기 주소에서도 서버 오류가 아니라 이유와 함께 400이다', async () => {
		const { record } = await createVaultDatabase(account, 'refuse', [], 'owner', 'owner-pass1');
		const dbKey = issueKey(record.id, 'site', 'rw');
		const send = (path: string, body: object, user?: string) => call(path, dbKey, { database: 'refuse', body, user });
		const token = (await send('auth/login', { login: 'owner', password: 'owner-pass1' })).body.token;
		for (const sql of ["ATTACH 'x.db' AS x", "VACUUM INTO 'y.db'", 'PRAGMA writable_schema=ON', 'SELECT 1; SELECT 2']) {
			for (const refused of [await send('exec', { sql }, token), await send('batch', { statements: [{ sql }] }, token)])
				expect([refused.status, refused.body.error.code]).toEqual([400, 'STATEMENT_NOT_ALLOWED']);
		}
	});
});

describe('로그인 확인', () => {
	test('살아 있는 열쇠는 알려 주고, 풀린 열쇠와 틀린 비밀번호는 다른 코드다', async () => {
		const { record } = await createVaultDatabase(account, 'whoami', [], 'owner', 'owner-pass1');
		const dbKey = issueKey(record.id, 'site', 'rw');
		const send = (path: string, body?: object, user?: string) => call(path, dbKey, { database: 'whoami', body, user, method: body ? 'POST' : 'GET' });
		const login = (await send('auth/login', { login: 'owner', password: 'owner-pass1' })).body;

		const alive = await send('auth/me', undefined, login.token);
		expect(alive.status).toBe(200);
		expect(alive.body.userId).toBeString();
		expect(alive.body.expiresAt).toBeGreaterThan(Date.now());
		expect((await send('auth/password', { password: 'wrong-pass1', newPassword: 'owner-pass2' }, login.token)).body.error.code).toBe('AUTH_FAILED');

		await call('auth/logout', dbKey, { database: 'whoami', user: login.token, method: 'POST' });
		for (const token of [login.token, 'dbxs_no.no', 'garbage']) {
			const gone = await send('auth/me', undefined, token);
			expect([gone.status, gone.body.error.code]).toEqual([401, 'SESSION_EXPIRED']);
		}
		expect((await send('auth/password', { password: 'owner-pass1', newPassword: 'owner-pass2' }, login.token)).body.error.code).toBe('SESSION_EXPIRED');

		// 틀린 열쇠를 끼워 넣어도 비밀번호 실패 횟수는 되돌아가지 않는다.
		const again = (await send('auth/login', { login: 'owner', password: 'owner-pass1' })).body.token;
		const forged = `${again.split('.')[0]}.forged`;
		const codes = [];
		for (let i = 0; i < 4; i++) {
			await send('auth/keys', { password: 'wrong-pass1' }, again);
			codes.push((await send('auth/keys', { password: 'wrong-pass1' }, forged)).body.error.code);
		}
		expect(codes).toContain('TOO_MANY_ATTEMPTS');
	});
});

describe('비밀번호와 아이디 변경', () => {
	test('비밀번호를 바꾸면 다른 로그인만 끊기고, 아이디는 이메일로 바꿀 수 있다', async () => {
		const { record } = await createVaultDatabase(account, 'change', [{ name: 'notes', columns: { body: 'TEXT' } }], 'owner', 'owner-pass1');
		const dbKey = issueKey(record.id, 'site', 'rw');
		const send = (path: string, body: unknown, user?: string) => call(path, dbKey, { database: 'change', user, body });
		const login = async (id: string, password: string) => (await send('auth/login', { login: id, password })).body.token as string;

		const joined = await send('auth/signup', { login: 'Lee+shop@Example.com', password: 'lee-pass1' });
		expect(joined.status).toBe(200);
		const here = await login('lee+shop@example.com', 'lee-pass1');
		const there = await login('lee+shop@example.com', 'lee-pass1');
		await send('exec', { sql: "INSERT INTO notes (body) VALUES ('남는 메모')" }, here);
		const made = (await send('auth/keys', { password: 'lee-pass1' }, here)).body.key;

		expect((await send('auth/password', { password: 'wrong-pass1', newPassword: 'lee-pass2' }, here)).status).toBe(401);
		expect((await send('auth/password', { password: 'lee-pass1', newPassword: 'short' }, here)).body.error.code).toBe('WEAK_PASSWORD');
		expect((await send('auth/password', { password: 'lee-pass1', newPassword: 'lee-pass2' }, here)).body.ok).toBe(true);
		const read = { sql: 'SELECT body FROM notes' };
		expect((await send('query', read, here)).body.rows).toEqual([['남는 메모']]);
		expect((await send('query', read, there)).status).toBe(401);
		expect((await send('auth/login', { login: 'lee+shop@example.com', password: 'lee-pass1' })).status).toBe(401);
		expect((await viaMcp(made, read.sql, 'change')).rows).toEqual([['남는 메모']]);

		expect((await send('auth/login-id', { password: 'lee-pass2', login: 'owner' }, here)).body.error.code).toBe('LOGIN_TAKEN');
		expect((await send('auth/login-id', { password: 'lee-pass2', login: 'new@example.com' }, here)).body.ok).toBe(true);
		expect((await send('auth/login', { login: 'lee+shop@example.com', password: 'lee-pass2' })).status).toBe(401);
		expect((await send('query', read, await login('NEW@example.com', 'lee-pass2'))).body.rows).toEqual([['남는 메모']]);
		// 비밀번호를 바꾸기 전의 복구키도 그대로 쓴다.
		const recovered = await send('auth/recover', { login: 'new@example.com', recoveryKey: joined.body.recoveryKey, newPassword: 'lee-pass3' });
		expect(recovered.status).toBe(200);

		const owner = await login('owner', 'owner-pass1');
		expect((await send('auth/login-id', { password: 'owner-pass1', login: 'boss@example.com' }, owner)).body.error.code).toBe('MASTER_ACCOUNT');
	});
});

describe('관리 화면의 마스터 비밀번호 변경', () => {
	test('마스터 계정의 복구 키로만 바꾸고, MCP용 키는 그대로다', async () => {
		const made = await createVaultDatabase(account, 'recovery', [], 'owner', 'owner-pass1');
		const { record } = made;
		const dbKey = issueKey(record.id, 'site', 'rw');
		const joined = await call('auth/signup', dbKey, { database: 'recovery', body: { login: 'other', password: 'other-pass1' } });
		await expect(recoverMaster(record, 'other', joined.body.recoveryKey, 'other-pass2')).rejects.toThrow('마스터 계정');
		await expect(recoverMaster(record, 'owner', joined.body.recoveryKey, 'owner-pass2')).rejects.toThrow();

		const { userKeys } = await masterKeys(record, 'owner', 'owner-pass1', { intent: 'issue', label: '', write: false });
		const next = await recoverMaster(record, 'owner', made.recoveryKey, 'owner-pass2');
		expect(next.recoveryKey).not.toBe(made.recoveryKey);
		await expect(masterKeys(record, 'owner', 'owner-pass1', { intent: 'list' })).rejects.toThrow();
		expect(await revealMasterKey(record, 'owner', 'owner-pass2', userKeys[0].id)).toStartWith('dbxk_');
		await expect(recoverMaster(record, 'owner', made.recoveryKey, 'owner-pass3')).rejects.toThrow();
	});
});

describe('암호 DB MCP', () => {
	let db: DbRecord;
	let dbKey = '';
	let full = '';
	let reader = '';

	beforeAll(async () => {
		db = (await createVaultDatabase(account, 'notes', [{ name: 'notes', columns: { body: 'TEXT' } }], 'owner', 'owner-pass1')).record;
		dbKey = issueKey(db.id, 'site', 'rw');
		const session = (await call('auth/login', dbKey, { database: 'notes', body: { login: 'owner', password: 'owner-pass1' } })).body.token;
		const issue = async (write: boolean) =>
			(await call('auth/keys', dbKey, { database: 'notes', user: session, body: { password: 'owner-pass1', write } })).body.key;
		full = await issue(true);
		reader = await issue(false);
	});

	const rpc = async (key: string, method: string, params: object = {}, database = 'notes') => {
		const response = await app.handle(
			new Request(`http://localhost/api/tester/${database}/mcp`, {
				method: 'POST',
				headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
				body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
			})
		);
		return { status: response.status, body: (await response.json()) as any };
	};
	const tool = async (key: string, name: string, args: object = {}) => {
		const { body } = await rpc(key, 'tools/call', { name, arguments: args });
		return { isError: Boolean(body.result.isError), text: body.result.content[0].text as string };
	};
	const names = async (key: string) => (await rpc(key, 'tools/list')).body.result.tools.map((t: any) => t.name).sort();

	test('사용자 키의 권한에 따라 도구를 주고, 구조 바꾸기 도구는 없다', async () => {
		expect(await names(full)).toEqual(['batch', 'describe_table', 'execute', 'list_tables', 'query', 'read_guide']);
		expect(await names(reader)).toEqual(['describe_table', 'list_tables', 'query', 'read_guide']);
	});

	test('쓰고 읽으며, query는 읽기만 한다', async () => {
		const write = { sql: 'INSERT INTO notes (body) VALUES ($b)', params: { b: '메모' } };
		expect(JSON.parse((await tool(full, 'execute', write)).text).changes).toBe(1);
		expect(JSON.parse((await tool(reader, 'query', { sql: 'SELECT body FROM notes' })).text).rows).toEqual([['메모']]);
		expect((await tool(full, 'query', write)).text).toContain('execute');
		expect((await tool(full, 'execute', { sql: 'DROP TABLE notes' })).isError).toBe(true);
		expect((await tool(full, 'query', { sql: 'SELECT * FROM _users' })).isError).toBe(true);
		expect(JSON.parse((await tool(full, 'list_tables')).text)).toEqual([{ name: 'notes' }]);
		expect((await tool(full, 'describe_table', { table: 'notes' })).text).toContain('body');
		expect((await tool(full, 'read_guide')).text).toContain('암호 DB');
	});

	test('OAuth 로그인으로는 연결할 수 없다', async () => {
		const { id } = registerClient({ client_name: 'test', redirect_uris: ['http://localhost/cb'] });
		const url = new URL('http://localhost/oauth/authorize');
		url.search = new URLSearchParams({
			client_id: id,
			redirect_uri: 'http://localhost/cb',
			response_type: 'code',
			code_challenge: 'a'.repeat(43),
			code_challenge_method: 'S256',
			resource: 'http://localhost/api/tester/notes/mcp'
		}).toString();
		const result = await readAuthorization(url, account);
		expect(result).toMatchObject({ ok: false, message: expect.stringContaining('MCP용 키') });
	});

	test('batch는 전부 실행하거나 전부 되돌린다', async () => {
		const insert = (b: string) => ({ sql: 'INSERT INTO notes (body) VALUES ($b)', params: { b } });
		const count = async () => JSON.parse((await tool(full, 'query', { sql: 'SELECT count(*) FROM notes' })).text).rows[0][0];
		const before = await count();
		const done = await tool(full, 'batch', { statements: [insert('one'), insert('two')] });
		expect(JSON.parse(done.text).results.map((r: any) => r.changes)).toEqual([1, 1]);
		expect((await tool(full, 'batch', { statements: [insert('three'), { sql: 'DROP TABLE notes' }] })).isError).toBe(true);
		expect(await count()).toBe(before + 2);

		expect((await tool(full, 'batch', { statements: [] })).isError).toBe(true);
	});

	test('DB 키와 다른 DB의 주소, 틀린 키는 연결되지 않는다', async () => {
		expect((await rpc(dbKey, 'tools/list')).body.error.code).toBe('USER_KEY_REQUIRED');
		expect((await rpc('dbxk_no.no', 'tools/list')).status).toBe(401);
		expect((await rpc(full, 'tools/list', {}, 'plain')).status).toBe(401);
	});
});
