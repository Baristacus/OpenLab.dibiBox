import { Database } from 'bun:sqlite';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { app } from './app.ts';
import { databaseSpec, docsPage } from './spec.ts';
import { schema } from '../db/engine.ts';
import { skillFile } from '../mcp/guide.ts';
import { closeSystemDb, dataDir, systemDb } from '../db/system.ts';
import { backupDatabase, createDatabase, restoreDatabase } from '../db/databases.ts';
import { issueKey, listKeys, reissueKey } from '../keys/index.ts';

const dir = mkdtempSync(join(tmpdir(), 'dibibox-test-'));
process.env.DIBIBOX_DATA_DIR = dir;
let ro = '';
let rw = '';
let other = '';
let main: ReturnType<typeof createDatabase>;

beforeAll(() => {
	systemDb().run("INSERT INTO accounts (id, name, password_hash, created_at) VALUES ('1', 'tester', 'x', 0)");
	main = createDatabase({ id: '1', name: 'tester' }, 'main');
	const second = createDatabase({ id: '1', name: 'tester' }, 'second');
	ro = issueKey(main.id, 'read', 'ro');
	rw = issueKey(main.id, 'write', 'rw');
	other = issueKey(second.id, 'other', 'rw');
});
afterAll(() => {
	closeSystemDb();
	rmSync(dir, { recursive: true, force: true });
});

async function call(path: string, key: string, body?: unknown, headers: Record<string, string> = {}) {
	const response = await app.handle(
		new Request(`http://localhost/api/tester/main/${path}`, {
			method: body === undefined ? 'GET' : 'POST',
			headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', ...headers },
			body: body === undefined ? undefined : JSON.stringify(body)
		})
	);
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : null };
}

describe('HTTP API', () => {
	test('exec, batch, query, schema', async () => {
		expect((await call('exec', rw, { sql: 'CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT)' })).status).toBe(200);
		const inserted = await call('exec', rw, { sql: 'INSERT INTO t (name) VALUES ($name)', params: { name: '가' } });
		expect(inserted.body).toEqual({ changes: 1, lastInsertId: 1 });
		const batched = await call('batch', rw, {
			statements: [{ sql: "INSERT INTO t (name) VALUES ('b')" }, { sql: "UPDATE t SET name = 'c' WHERE id = 2" }]
		});
		expect(batched.body.results).toHaveLength(2);
		const read = await call('query', ro, { sql: 'SELECT id, name FROM t ORDER BY id' });
		expect(read.body.columns).toEqual(['id', 'name']);
		expect(read.body.rows).toEqual([[1, '가'], [2, 'c']]);
		expect((await call('query', ro, { sql: 'SELECT * FROM t WHERE id = 99' })).body.rows).toEqual([]);
		expect((await call('schema', ro)).body.tables[0].name).toBe('t');
	});

	test('a failing batch is rolled back', async () => {
		const result = await call('batch', rw, {
			statements: [{ sql: "INSERT INTO t (name) VALUES ('x')" }, { sql: 'INSERT INTO missing VALUES (1)' }]
		});
		expect(result.body.error.code).toBe('SQL_ERROR');
		expect((await call('query', ro, { sql: 'SELECT count(*) FROM t' })).body.rows).toEqual([[2]]);
	});

	test('/query rejects writes even with a read-write key', async () => {
		for (const sql of [
			'DELETE FROM t',
			'WITH x AS (SELECT 1) DELETE FROM t',
			'CREATE TEMP TABLE z (a)',
			'/* c */ insert into t (name) values (1)',
			'EXPLAIN DELETE FROM t'
		]) {
			expect((await call('query', rw, { sql })).body.error.code).toBe('WRITE_NOT_ALLOWED');
		}
		expect((await call('query', ro, { sql: 'SELECT count(*) FROM t' })).body.rows).toEqual([[2]]);
	});

	test('dangerous statements are blocked on every write path', async () => {
		const copy = join(dir, 'copy.db');
		for (const sql of [
			`ATTACH DATABASE '${dir}/tester/second.db' AS o`,
			`/**/attach '${dir}/tester/second.db' as o`,
			`;ATTACH 'x' AS o`,
			`SELECT 1; ATTACH 'x' AS o`,
			`EXPLAIN ATTACH 'x' AS o`,
			`VACUUM INTO '${copy}'`,
			`VACUUM main INTO '${copy}'`,
			`SELECT load_extension('x')`,
			`SELECT "load_extension"('x')`,
			'PRAGMA journal_mode = DELETE',
			'EXPLAIN PRAGMA writable_schema = 1',
			"CREATE TRIGGER x AFTER DELETE ON t BEGIN SELECT 1; END; ATTACH 'x' AS o; SELECT CASE WHEN 1 THEN 1 END",
			"SELECT $a(';') ; ATTACH 'x' AS o",
			'BEGIN',
			'COMMIT'
		]) {
			for (const path of ['query', 'exec']) {
				expect([sql, path, (await call(path, rw, { sql })).status]).toEqual([sql, path, 400]);
			}
			expect((await call('batch', rw, { statements: [{ sql }] })).status).toBe(400);
		}
		expect(await Bun.file(copy).exists()).toBe(false);
	});

	test('allowed reads and triggers keep working', async () => {
		for (const sql of ['PRAGMA table_info(t)', 'PRAGMA user_version', "SELECT replace('a;b', 'a', 'attach')", 'SELECT 1;']) {
			expect([sql, (await call('query', ro, { sql })).status]).toEqual([sql, 200]);
		}
		const trigger = 'CREATE TRIGGER tg AFTER DELETE ON t BEGIN SELECT 1; END';
		expect((await call('exec', rw, { sql: trigger })).status).toBe(200);
	});

	test('keys are scoped to one database and hashed', async () => {
		expect((await call('exec', ro, { sql: 'DELETE FROM t' })).body.error.code).toBe('READ_ONLY_KEY');
		expect((await call('batch', ro, { statements: [{ sql: 'DELETE FROM t' }] })).status).toBe(403);
		for (const key of [other, 'dbx_rw_nope', '']) {
			expect((await call('query', key, { sql: 'SELECT 1' })).status).toBe(401);
		}
		const stored = JSON.stringify(systemDb().query('SELECT * FROM api_keys').all());
		expect(stored.includes(rw)).toBe(false);
		const temp = issueKey(main.id, 'temp', 'ro');
		const id = listKeys(main.id).find((k) => k.label === 'temp')!.id;
		const next = reissueKey(main.id, id);
		expect((await call('query', temp, { sql: 'SELECT 1' })).status).toBe(401);
		expect((await call('query', next, { sql: 'SELECT 1' })).status).toBe(200);
	});

	test('errors always use the same shape', async () => {
		const missing = await app.handle(new Request('http://localhost/api/nothing'));
		expect((await missing.json()).error.code).toBe('NOT_FOUND');
		const broken = await app.handle(
			new Request('http://localhost/api/tester/main/query', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: '{'
			})
		);
		expect((await broken.json()).error.code).toBe('INVALID_JSON');
		expect((await call('query', ro, { sql: 'SELECT $a', params: [1] })).body.error.code).toBe('INVALID_REQUEST');
		expect((await call('query', ro, { sql: 'SELECT $a' })).body.error.code).toBe('SQL_ERROR');
	});

	test('backup and restore', async () => {
		const backup = backupDatabase(main);
		await call('exec', rw, { sql: 'DELETE FROM t' });
		await restoreDatabase(main, backup);
		expect((await call('query', ro, { sql: 'SELECT count(*) FROM t' })).body.rows).toEqual([[2]]);
		await expect(restoreDatabase(main, new TextEncoder().encode('not a database'))).rejects.toThrow();
	});
});

describe('last used', () => {
	test('writes the time and size at most once a minute, so repeated reads do not write system.db', async () => {
		const version = () => (other.query('PRAGMA data_version').get() as { data_version: number }).data_version;
		const other = new Database(join(dataDir(), 'system.db'), { readonly: true });
		const age = (ms: number) => {
			systemDb().run(`UPDATE api_keys SET last_used_at = ${Date.now() - ms}`);
			systemDb().run(`UPDATE databases SET last_used_at = ${Date.now() - ms}`);
		};
		const used = () => systemDb().query('SELECT min(last_used_at) AS t FROM api_keys WHERE last_used_at IS NOT NULL').get() as { t: number };
		try {
			await call('query', ro, { sql: 'SELECT 1' });
			const before = version();
			for (let i = 0; i < 5; i++) await call('query', ro, { sql: 'SELECT 1' });
			expect(version()).toBe(before);

			age(61_000);
			const old = used().t;
			const aged = version();
			await call('query', ro, { sql: 'SELECT 1' });
			expect(version()).not.toBe(aged);
			expect(systemDb().query('SELECT max(last_used_at) AS t FROM api_keys').get()).not.toEqual({ t: old });
		} finally {
			other.close();
		}
	});
});

describe('query rows', () => {
	test('keeps duplicate and unusual column names, and stops after 10,000 rows', async () => {
		const query = async (sql: string) => (await call('query', ro, { sql })).body;
		expect(await query('SELECT 1 AS a, 2 AS a')).toMatchObject({ columns: ['a', 'a'], rows: [[1, 2]] });
		expect(await query('SELECT 1 AS "__proto__", 2 AS "constructor", NULL AS n')).toMatchObject({ rows: [[1, 2, null]] });
		const series = (n: number) => `WITH RECURSIVE s(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM s WHERE i < ${n}) SELECT i FROM s`;
		expect((await query(series(10_000))).rows).toHaveLength(10_000);
		expect((await query(series(10_001))).error.code).toBe('TOO_MANY_ROWS');
		expect(await query('SELECT 1 AS a WHERE 0')).toMatchObject({ columns: ['a'], rows: [] });
	});
});

describe('MCP', () => {
	const rpc = (key: string, method: string, params: unknown = {}) =>
		call('mcp', key, { jsonrpc: '2.0', id: 1, method, params }, { accept: 'application/json, text/event-stream' });

	test('execute is visible to read-write keys only', async () => {
		const names = async (key: string) =>
			(await rpc(key, 'tools/list')).body.result.tools.map((t: { name: string }) => t.name);
		expect(await names(ro)).toEqual(['read_guide', 'list_tables', 'describe_table', 'query']);
		expect(await names(rw)).toEqual(['read_guide', 'list_tables', 'describe_table', 'query', 'execute', 'batch', 'migrate']);
		const denied = await rpc(ro, 'tools/call', { name: 'execute', arguments: { sql: 'DELETE FROM t' } });
		expect(denied.body.result?.isError ?? !!denied.body.error).toBe(true);
	});

	test('batch runs all statements or none', async () => {
		const call = async (name: string, args: object) => (await rpc(rw, 'tools/call', { name, arguments: args })).body.result;
		await call('execute', { sql: 'CREATE TABLE batched (v TEXT UNIQUE)' });
		const insert = (v: string) => ({ sql: 'INSERT INTO batched VALUES ($v)', params: { v } });
		const done = await call('batch', { statements: [insert('a'), insert('b')] });
		expect(JSON.parse(done.content[0].text).results.map((r: { changes: number }) => r.changes)).toEqual([1, 1]);
		expect((await call('batch', { statements: [insert('c'), insert('a')] })).isError).toBe(true);
		expect((await call('batch', { statements: [insert('d'), { sql: "ATTACH 'x' AS o" }] })).isError).toBe(true);
		const rows = await call('query', { sql: 'SELECT v FROM batched ORDER BY v' });
		expect(JSON.parse(rows.content[0].text).rows).toEqual([['a'], ['b']]);
		await call('execute', { sql: 'DROP TABLE batched' });
		const denied = await rpc(ro, 'tools/call', { name: 'batch', arguments: { statements: [insert('e')] } });
		expect(denied.body.result?.isError ?? !!denied.body.error).toBe(true);
	});

	test('a write sent to query points at the MCP tool, not the HTTP address', async () => {
		const message = async (key: string) =>
			(await rpc(key, 'tools/call', { name: 'query', arguments: { sql: 'DELETE FROM t' } })).body.result.content[0].text;
		expect(await message(rw)).toContain('execute 도구');
		expect(await message(ro)).toContain('읽기 전용 키');
		expect(await message(rw)).not.toContain('/exec');
	});

	test('delivers the usage guide with the connection', async () => {
		const start = await rpc(ro, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
		const { instructions } = start.body.result;
		expect(instructions).toContain('읽기 전용');
		expect(instructions).toContain('read_guide');
		// Claude Code는 긴 안내를 잘라 낸다.
		expect(instructions.length).toBeLessThan(2000);
		const tool = (await rpc(rw, 'tools/call', { name: 'read_guide', arguments: {} })).body.result.content[0].text;
		expect(tool).toContain('## 안전하게 쓰기');
		expect(tool).not.toContain('claude mcp add');
		const resource = (await rpc(rw, 'resources/read', { uri: 'dibibox://guide' })).body.result.contents[0].text;
		expect(resource).toBe(tool);
	});

	test('fills the downloadable skill with this database address', () => {
		const file = skillFile('https://db.example.com', 'tester', 'main');
		expect(file).toStartWith('---\nname: dibibox-main\n');
		expect(file).toContain('https://db.example.com/api/tester/main/mcp');
		expect(file).not.toContain('계정명');
		expect(file).not.toContain('127.0.0.1');
	});

	test('migrate applies several statements, and a dry run leaves the database as it was', async () => {
		const tool = async (key: string, name: string, args: object) =>
			(await rpc(key, 'tools/call', { name, arguments: args })).body;
		const tables = async () => (await tool(rw, 'list_tables', {})).result.content[0].text;
		const sql = 'CREATE TABLE m1 (id INTEGER PRIMARY KEY); CREATE TABLE m2 (id INTEGER);';
		const denied = await tool(ro, 'migrate', { sql });
		expect(denied.result?.isError ?? !!denied.error).toBe(true);
		const tried = (await tool(rw, 'migrate', { sql, dryRun: true })).result;
		expect(JSON.parse(tried.content[0].text)).toMatchObject({ statements: 2, applied: false });
		expect(await tables()).not.toContain('m1');
		expect((await tool(rw, 'migrate', { sql })).result.content[0].text).toContain('"applied":true');
		expect(await tables()).toContain('m2');
	});

	test('query is read-only and execute follows the /exec rules', async () => {
		const tool = async (name: string, sql: string) =>
			(await rpc(rw, 'tools/call', { name, arguments: { sql } })).body.result;
		expect((await tool('query', 'DELETE FROM t')).isError).toBe(true);
		expect((await tool('execute', "ATTACH 'x' AS o")).isError).toBe(true);
		expect((await tool('execute', `VACUUM INTO '${dir}/m.db'`)).isError).toBe(true);
		expect((await tool('query', 'SELECT count(*) AS n FROM t')).content[0].text).toContain('[[2]]');
	});
});

describe('per-database API docs', () => {
	test('every example runs against the real tables, and hostile names stay harmless', async () => {
		const ddl = [
			'CREATE TABLE authors (id INTEGER PRIMARY KEY, name TEXT NOT NULL, joined TEXT DEFAULT CURRENT_TIMESTAMP)',
			'CREATE TABLE "order" ("group" TEXT NOT NULL, "제목 (안)" TEXT, price REAL, PRIMARY KEY ("group", "제목 (안)")) WITHOUT ROWID',
			'CREATE TABLE "<img src=x onerror=alert(1)></script>" (only_id INTEGER PRIMARY KEY)',
			'CREATE VIEW author_names AS SELECT id, name FROM authors'
		];
		for (const sql of ddl) expect((await call('exec', rw, { sql })).status).toBe(200);
		expect((await call('openapi.json', other)).status).toBe(401);

		const { status, body } = await call('openapi.json', ro);
		expect(status).toBe(200);
		expect(body.servers).toEqual([{ url: 'http://localhost' }]);
		expect(body.info.description).toContain('## 테이블 authors');
		expect(body.info.description).not.toContain('<img');

		const examples = (path: string) =>
			Object.values(body.paths[`/api/tester/main/${path}`].post.requestBody.content['application/json'].examples).map((e: any) => e.value);
		// 추가, 수정, 삭제 순서로 실제 실행해 본다.
		for (const example of examples('exec')) {
			const result = await call('exec', rw, example);
			expect([example.sql, result.status]).toEqual([example.sql, 200]);
		}
		for (const example of examples('query')) {
			const result = await call('query', ro, example);
			expect([example.sql, result.status]).toEqual([example.sql, 200]);
		}
		expect(examples('query').some((e) => e.sql === 'SELECT * FROM author_names LIMIT 20')).toBe(true);

		const page = docsPage(databaseSpec('http://localhost', 'tester', 'main', (await schema(main)).tables));
		expect(page.match(/<\/script>/g)).toHaveLength(2);
		for (const name of ['authors', '"order"', '"<img src=x onerror=alert(1)></script>"'])
			await call('exec', rw, { sql: `DROP TABLE ${name}` });
		await call('exec', rw, { sql: 'DROP VIEW author_names' });
	});
});
