import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { eq, sql } from 'drizzle-orm';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { app } from '../src/lib/server/api/app.ts';
import { createDatabase } from '../src/lib/server/db/databases.ts';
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
