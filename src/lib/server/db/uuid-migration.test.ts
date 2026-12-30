import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { authenticate, hashToken, listKeys } from '../keys/index.ts';
import { authenticateToken, listGrants } from '../oauth/index.ts';
import { closeSystemDb, MIGRATIONS, systemDb } from './system.ts';

const dir = mkdtempSync(join(tmpdir(), 'dibibox-uuid-'));
const previous = process.env.DIBIBOX_DATA_DIR;
afterAll(() => {
	process.env.DIBIBOX_DATA_DIR = previous;
	closeSystemDb();
	rmSync(dir, { recursive: true, force: true });
});

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('UUID migration', () => {
	test('keeps rows, references, order and credentials', () => {
		// 숫자 ID를 쓰던 때(버전 3)의 system.db를 만든다.
		const old = new Database(join(dir, 'system.db'), { create: true });
		old.run('PRAGMA journal_mode = WAL');
		for (const step of MIGRATIONS.slice(0, 3)) old.run(step as string);
		old.run('PRAGMA user_version = 3');
		const key = 'dbx_rw_old-key';
		const token = 'dbo_at_old-token';
		const later = Date.now() + 60_000;
		old.run("INSERT INTO accounts VALUES (1, 'tester', 'hash', 1000)");
		old.run("INSERT INTO databases VALUES (7, 1, 'main', 'tester/main.db', 0, 2000, NULL)");
		old.run(`INSERT INTO api_keys VALUES (1, 7, 'first', 'dbx_rw_old', '${hashToken(key)}', 'rw', 3000, NULL, NULL)`);
		old.run("INSERT INTO api_keys VALUES (2, 7, 'second', 'dbx_ro_old', 'other', 'ro', 3000, NULL, NULL)");
		old.run("INSERT INTO sessions VALUES ('session', 1, 9999999999999)");
		old.run("INSERT INTO oauth_grants VALUES (4, 7, 'dbc_x', 'CLI', 'ro', 4000, NULL)");
		old.run(`INSERT INTO oauth_codes VALUES ('used', 7, 'dbc_x', 'CLI', 'http://localhost/cb', 'c', 'ro', ${later}, 99)`);
		old.run(`INSERT INTO oauth_tokens VALUES ('${hashToken(token)}', 4, 'access', ${later}, NULL)`);
		old.run("INSERT INTO passkeys VALUES (1, 1, 'cred', x'0102', 5, '[]', 'laptop', 5000, NULL)");
		old.close();

		process.env.DIBIBOX_DATA_DIR = dir;
		const db = systemDb();
		const one = (sql: string) => db.query(sql).get() as Record<string, any>;
		const account = one('SELECT * FROM accounts');
		const database = one('SELECT * FROM databases');
		for (const id of [account.id, database.id, one('SELECT id FROM passkeys').id]) expect(id).toMatch(UUID_V7);
		expect(database.account_id).toBe(account.id);
		expect(one('SELECT account_id FROM sessions').account_id).toBe(account.id);
		expect(one('SELECT account_id, counter, public_key FROM passkeys')).toEqual({
			account_id: account.id,
			counter: 5,
			public_key: new Uint8Array([1, 2])
		});
		// 최신순(나중에 만든 것이 위)이 그대로다.
		expect(listKeys(database.id).map((k) => k.label)).toEqual(['second', 'first']);
		// 예전에 내준 키와 토큰이 그대로 통한다.
		expect(authenticate(`Bearer ${key}`, 'tester', 'main')).toMatchObject({ permission: 'rw' });
		expect(authenticateToken(token, 'tester', 'main')).toMatchObject({ permission: 'ro' });
		expect(listGrants(database.id)).toHaveLength(1);
		expect(one('SELECT grant_id FROM oauth_codes').grant_id).toBe('removed');
		// 외래 키 검사가 다시 켜져 있고, 따라 지우기도 동작한다.
		db.run('DELETE FROM accounts');
		for (const table of ['databases', 'api_keys', 'sessions', 'oauth_grants', 'oauth_tokens', 'passkeys'])
			expect([table, one(`SELECT count(*) AS n FROM ${table}`).n]).toEqual([table, 0]);
	});
});
