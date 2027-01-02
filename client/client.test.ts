import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { eq, sql } from 'drizzle-orm';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { app } from '../src/lib/server/api/app.ts';
import { createDatabase, createVaultDatabase } from '../src/lib/server/db/databases.ts';
import { closeSystemDb, systemDb } from '../src/lib/server/db/system.ts';
import { issueKey } from '../src/lib/server/keys/index.ts';
import { createClient, toNamed, type Client } from './dibibox.ts';
import { drizzleDibiBox } from './drizzle.ts';
import { PrismaDibiBox } from './prisma.ts';

const dir = mkdtempSync(join(tmpdir(), 'dibibox-client-'));
const previous = process.env.DIBIBOX_DATA_DIR;
const posts = sqliteTable('posts', {
	id: integer('id').primaryKey(),
	title: text('title').notNull(),
	draft: integer('draft', { mode: 'boolean' }).notNull().default(false)
});
const tags = sqliteTable('tags', { id: integer('id').primaryKey(), postId: integer('post_id'), title: text('title') });
let rw: Client;
let ro: Client;

beforeAll(async () => {
	process.env.DIBIBOX_DATA_DIR = dir;
	systemDb().run("INSERT INTO accounts VALUES ('1', 'tester', 'x', 0)");
	const record = createDatabase({ id: '1', name: 'tester' }, 'main');
	const options = { url: 'http://localhost/api/tester/main/', fetch: (url: string, init: RequestInit) => app.handle(new Request(url, init)) };
	rw = createClient({ ...options, key: issueKey(record.id, 'rw', 'rw') });
	ro = createClient({ ...options, key: issueKey(record.id, 'ro', 'ro') });
	await rw.exec('CREATE TABLE posts (id INTEGER PRIMARY KEY, title TEXT NOT NULL, draft INTEGER NOT NULL DEFAULT 0)');
	await rw.exec('CREATE TABLE tags (id INTEGER PRIMARY KEY, post_id INTEGER, title TEXT)');
});
afterAll(() => {
	process.env.DIBIBOX_DATA_DIR = previous;
	closeSystemDb();
	rmSync(dir, { recursive: true, force: true });
});

describe('client', () => {
	test('reads, writes, returning and blobs', async () => {
		const added = await rw.exec('INSERT INTO posts (title) VALUES ($title) RETURNING id, title', { title: '첫 글' });
		expect(added).toMatchObject({ changes: 1, lastInsertId: 1, rows: [[1, '첫 글']] });
		expect(await ro.get('SELECT title FROM posts WHERE id = $id', { id: 1 })).toEqual({ title: '첫 글' });
		expect(await ro.get('SELECT title FROM posts WHERE id = 99')).toBeUndefined();
		expect((await ro.query("SELECT x'0102' AS b")).rows[0][0]).toEqual(new Uint8Array([1, 2]));
		expect((await rw.exec('UPDATE posts SET title = title WHERE id = 99 RETURNING id')).changes).toBe(0);
	});

	test('errors carry the server code', async () => {
		await expect(ro.exec('DELETE FROM posts')).rejects.toMatchObject({ status: 403, code: 'READ_ONLY_KEY' });
		await expect(ro.query('nonsense')).rejects.toMatchObject({ name: 'DibiBoxError' });
		await expect(rw.exec('SELECT $a', { a: new Date() as never })).rejects.toThrow(TypeError);
	});

	test('batch is all or nothing', async () => {
		await expect(
			rw.batch([{ sql: "INSERT INTO posts (title) VALUES ('x')" }, { sql: 'INSERT INTO nowhere VALUES (1)' }])
		).rejects.toMatchObject({ code: 'SQL_ERROR' });
		expect(await ro.get('SELECT count(*) AS n FROM posts')).toEqual({ n: 1 });
	});
});

describe('암호 DB', () => {
	test('가입, 로그인, 사용자별 데이터, 사용자 키, Drizzle', async () => {
		const { record } = await createVaultDatabase({ id: '1', name: 'tester' }, 'vault', [{ name: 'memos', columns: { body: 'TEXT' } }], 'owner', 'owner-pass1');
		const options = { url: 'http://localhost/api/tester/vault', fetch: (url: string, init: RequestInit) => app.handle(new Request(url, init)) };
		const site = createClient({ ...options, key: issueKey(record.id, 'site', 'rw') });
		const { recoveryKey } = await site.auth.signup('gildong', 'gildong-pass1');
		const me = site.as((await site.auth.login('gildong', 'gildong-pass1')).token);
		await me.exec('INSERT INTO memos (body) VALUES ($body)', { body: 'gildong의 메모' });
		expect(await me.all('SELECT body FROM memos')).toEqual([{ body: 'gildong의 메모' }]);
		const owner = site.as((await site.auth.login('owner', 'owner-pass1')).token);
		expect(await owner.all('SELECT body FROM memos')).toEqual([]);

		// MCP용 키는 MCP에서만 쓰므로 HTTP 클라이언트로는 열 수 없다.
		const made = await me.auth.createKey('gildong-pass1', { label: 'agent', write: false });
		const agent = createClient({ ...options, key: made.key });
		expect(await agent.all('SELECT body FROM memos').catch((error) => error)).toMatchObject({ code: 'USER_KEY_MCP_ONLY' });
		expect(await me.auth.keys()).toMatchObject([{ id: made.id, label: 'agent', write: false, expiresAt: null }]);
		await me.auth.revokeKey(made.id);

		// Drizzle은 비운 열에 null을 보내므로 id는 직접 만들고 user_id는 스키마에 두지 않는다.
		const memos = sqliteTable('memos', { id: text('id').primaryKey().$defaultFn(() => Bun.randomUUIDv7()), body: text('body') });
		const db = drizzleDibiBox(me);
		const [added] = await db.insert(memos).values({ body: 'drizzle' }).returning();
		expect(await db.select().from(memos).where(eq(memos.id, added.id)).get()).toEqual({ id: added.id, body: 'drizzle' });

		await me.batch([{ sql: 'INSERT INTO memos (body) VALUES ($b)', params: { b: 'batch1' } }, { sql: 'INSERT INTO memos (body) VALUES ($b)', params: { b: 'batch2' } }]);
		await db.batch([db.insert(memos).values({ body: 'drizzle-batch' }), db.delete(memos).where(eq(memos.body, 'batch1'))]);
		expect(await me.all("SELECT body FROM memos WHERE body LIKE '%batch%' ORDER BY body")).toEqual([{ body: 'batch2' }, { body: 'drizzle-batch' }]);

		await site.auth.recover('gildong', recoveryKey, 'gildong-pass2');
		expect(await me.all('SELECT 1').catch((error) => error)).toMatchObject({ status: 401 });
		const again = site.as((await site.auth.login('gildong', 'gildong-pass2')).token);
		await again.auth.reissueRecovery('gildong-pass2');
		await again.auth.logout();
		const last = site.as((await site.auth.login('gildong', 'gildong-pass2')).token);
		await last.auth.withdraw('gildong-pass2');
		expect(await site.auth.login('gildong', 'gildong-pass2').catch((error) => error)).toMatchObject({ status: 401 });
	});
});

describe('drizzle', () => {
	test('keeps ? inside strings and comments', () => {
		expect(toNamed("SELECT '?', \"a?\" FROM t WHERE x = ? -- ?\n AND y = ?", [1, 2])).toEqual({
			sql: "SELECT '?', \"a?\" FROM t WHERE x = $p0 -- ?\n AND y = $p1",
			params: { p0: 1, p1: 2 }
		});
	});

	test('select, insert returning, update, join, batch', async () => {
		const db = drizzleDibiBox(rw);
		const [post] = await db.insert(posts).values({ title: '둘째', draft: true }).returning();
		expect(post).toEqual({ id: 2, title: '둘째', draft: true });
		await db.update(posts).set({ title: '고침' }).where(eq(posts.id, 2));
		expect(await db.select().from(posts).where(eq(posts.id, 2)).get()).toEqual({ id: 2, title: '고침', draft: true });
		expect(await db.select().from(posts).where(eq(posts.id, 99)).get()).toBeUndefined();
		// 두 표의 열 이름이 같아도 섞이지 않는다.
		await db.insert(tags).values({ postId: 2, title: '태그' });
		expect(await db.select({ post: posts.title, tag: tags.title }).from(posts).innerJoin(tags, eq(tags.postId, posts.id))).toEqual([
			{ post: '고침', tag: '태그' }
		]);
		const [inserted, rows] = await db.batch([
			db.insert(posts).values({ title: '셋째' }).returning({ id: posts.id }),
			db.select({ n: sql<number>`count(*)` }).from(posts)
		]);
		expect(inserted).toEqual([{ id: 3 }]);
		expect(rows).toEqual([{ n: 3 }]);
		expect(await drizzleDibiBox(ro).select({ id: posts.id }).from(posts)).toHaveLength(3);
	});
});

describe('prisma adapter', () => {
	const run = (sql: string, args: unknown[] = []) => ({ sql, args, argTypes: args.map(() => ({ scalarType: 'unknown' as const, arity: 'scalar' as const })) });

	test('returns column names, types and affected rows', async () => {
		const db = await new PrismaDibiBox(rw).connect();
		await rw.exec('CREATE TABLE u (id INTEGER PRIMARY KEY, email TEXT UNIQUE, at TEXT)');
		expect(await db.executeRaw(run('INSERT INTO u (email, at) VALUES (?, ?)', ['a@example.com', new Date(0)]))).toBe(1);
		const result = await db.queryRaw(run('SELECT id, email, at FROM u WHERE id = ?', [1]));
		expect(result.columnNames).toEqual(['id', 'email', 'at']);
		expect(result.columnTypes).toEqual([128, 7, 10]);
		expect(result.rows).toEqual([[1, 'a@example.com', '1970-01-01T00:00:00.000+00:00']]);
		// 윈도우의 bun test는 expect().rejects 안에서 SQL 실행 프로세스의 응답을 받지 못해, 오류를 먼저 받는다.
		const duplicate = await db.queryRaw(run('INSERT INTO u (email) VALUES (?) RETURNING id', ['a@example.com'])).catch((error) => error);
		expect(duplicate).toMatchObject({
			cause: { kind: 'UniqueConstraintViolation', constraint: { fields: ['email'] } }
		});
	});

	test('refuses transactions unless told to ignore them', async () => {
		await expect((await new PrismaDibiBox(rw).connect()).startTransaction()).rejects.toThrow('트랜잭션');
		const ignoring = await new PrismaDibiBox(rw, { transactions: 'ignore' }).connect();
		await expect(ignoring.startTransaction()).resolves.toMatchObject({ options: { usePhantomQuery: true } });
	});
});

test('본문 없는 POST와 DELETE에도 content-type을 보낸다', async () => {
	const sent: [string, string | null][] = [];
	const client = createClient({
		url: 'http://localhost/api/me/db',
		key: 'dbx_rw_x',
		fetch: (async (_: string, init: RequestInit) => {
			sent.push([init.method!, new Headers(init.headers).get('content-type')]);
			return Response.json({ ok: true });
		}) as unknown as typeof fetch
	});
	await client.auth.logout();
	await client.auth.revokeKey('k');
	expect(sent).toEqual([
		['POST', 'application/json'],
		['DELETE', 'application/json']
	]);
});
