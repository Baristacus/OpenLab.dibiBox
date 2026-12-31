import { afterAll, beforeAll, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isForeignKeySwitch, splitScript } from '../guard/index.ts';
import { createDatabase, deleteDatabase, restoreDatabase, type DbRecord } from './databases.ts';
import { batch, beforeMigratePath, exec, migrate, query, schemaSql } from './engine.ts';
import { closeSystemDb, systemDb } from './system.ts';

const dir = mkdtempSync(join(tmpdir(), 'dibibox-migrate-'));
const previous = process.env.DIBIBOX_DATA_DIR;
beforeAll(() => {
	process.env.DIBIBOX_DATA_DIR = dir;
	systemDb().run("INSERT INTO accounts VALUES ('1','tester','x',0)");
});
afterAll(() => {
	process.env.DIBIBOX_DATA_DIR = previous;
	closeSystemDb();
	rmSync(dir, { recursive: true, force: true });
});

async function sample(name: string): Promise<DbRecord> {
	const record = createDatabase({ id: '1', name: 'tester' }, name);
	await batch(
		record,
		[
			'CREATE TABLE users (id INTEGER PRIMARY KEY, age TEXT)',
			'CREATE TABLE posts (id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id) ON DELETE CASCADE)',
			"INSERT INTO users VALUES (1, '20')",
			'INSERT INTO posts VALUES (1, 1), (2, 1)'
		].map((sql) => ({ sql, params: {} }))
	);
	return record;
}
const one = async (record: DbRecord, sql: string) => (await query(record, { sql, params: {} })).rows[0]?.[0];

// drizzle-kit이 열 타입을 바꿀 때 만드는 파일의 모양
const rebuild = `PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE \`__new_users\` (\`id\` integer PRIMARY KEY, \`age\` integer);
--> statement-breakpoint
INSERT INTO \`__new_users\`("id", "age") SELECT "id", "age" FROM \`users\`;--> statement-breakpoint
DROP TABLE \`users\`;--> statement-breakpoint
ALTER TABLE \`__new_users\` RENAME TO \`users\`;--> statement-breakpoint
PRAGMA foreign_keys=ON;`;

test('rebuilding a referenced table keeps the rows that point to it, and can be undone', async () => {
	const record = await sample('rebuild');
	expect(await migrate(record, rebuild)).toEqual({
		statements: 4,
		changes: { created: [], altered: [{ type: 'table', name: 'users' }], dropped: [] }
	});
	expect(await one(record, 'SELECT count(*) FROM posts')).toBe(2);
	expect(await one(record, 'SELECT typeof(age) FROM users')).toBe('integer');
	// 평소의 쓰기에서는 외래 키가 계속 켜져 있다.
	await expect(exec(record, { sql: 'INSERT INTO posts VALUES (9, 99)', params: {} })).rejects.toMatchObject({ code: 'SQL_ERROR' });

	const copy = new Database(beforeMigratePath(record), { readonly: true });
	expect(copy.query('SELECT typeof(age) AS t FROM users').get()).toEqual({ t: 'text' });
	copy.close();
	await restoreDatabase(record, await Bun.file(beforeMigratePath(record)).bytes());
	expect(await one(record, 'SELECT typeof(age) FROM users')).toBe('text');
	expect(await one(record, 'SELECT count(*) FROM posts')).toBe(2);
});

test('a failed or reference-breaking migration changes nothing and keeps the earlier copy', async () => {
	const record = await sample('broken');
	await migrate(record, 'ALTER TABLE users ADD COLUMN name TEXT;');
	const kept = await Bun.file(beforeMigratePath(record)).bytes();

	await expect(migrate(record, 'DROP TABLE users;')).rejects.toMatchObject({ code: 'FOREIGN_KEY_BROKEN' });
	await expect(migrate(record, 'DELETE FROM users;')).rejects.toMatchObject({ code: 'FOREIGN_KEY_BROKEN' });
	await expect(migrate(record, 'ALTER TABLE users ADD COLUMN x; SELECT * FROM missing;')).rejects.toThrow('2번째');
	expect(await one(record, 'SELECT count(*) FROM posts')).toBe(2);
	expect(await one(record, "SELECT count(*) FROM pragma_table_info('users') WHERE name = 'x'")).toBe(0);
	expect(await Bun.file(beforeMigratePath(record)).bytes()).toEqual(kept);
	expect(existsSync(beforeMigratePath(record) + '.tmp')).toBe(false);

	await deleteDatabase('1', 'broken');
	expect(existsSync(beforeMigratePath(record))).toBe(false);
});

test('a dry run reports the same result without touching the database or the earlier copy', async () => {
	const record = await sample('dryrun');
	await migrate(record, 'ALTER TABLE users ADD COLUMN name TEXT;');
	const kept = await Bun.file(beforeMigratePath(record)).bytes();

	expect(await migrate(record, 'DELETE FROM posts; ALTER TABLE users ADD COLUMN x;', true)).toMatchObject({
		statements: 2,
		changes: { altered: [{ type: 'table', name: 'users' }] }
	});
	await expect(migrate(record, 'DROP TABLE users;', true)).rejects.toMatchObject({ code: 'FOREIGN_KEY_BROKEN' });

	expect(await one(record, 'SELECT count(*) FROM posts')).toBe(2);
	expect(await one(record, "SELECT count(*) FROM pragma_table_info('users') WHERE name = 'x'")).toBe(0);
	expect(await Bun.file(beforeMigratePath(record)).bytes()).toEqual(kept);
	expect(existsSync(beforeMigratePath(record) + '.dryrun')).toBe(false);
});

test('statements hidden behind a trigger body cannot end the migration early', async () => {
	const record = await sample('hidden');
	const sql = `DELETE FROM posts;
CREATE TRIGGER t AFTER INSERT ON posts BEGIN SELECT 1 AS begin; END; COMMIT; DELETE FROM users; SELECT CASE 1 WHEN 1 THEN 2 END`;
	await expect(migrate(record, sql)).rejects.toThrow('한 문장');
	expect(await one(record, 'SELECT count(*) FROM posts')).toBe(2);
	expect(await one(record, 'SELECT count(*) FROM users')).toBe(1);
});

test('the exported schema rebuilds the same structure in an empty database', async () => {
	const record = await sample('export');
	await migrate(
		record,
		`CREATE INDEX posts_user ON posts(user_id);
		CREATE VIEW base AS SELECT id FROM users;
		CREATE VIEW "위 뷰" AS SELECT id FROM base;
		DROP VIEW base;
		CREATE VIEW base AS SELECT id, age FROM users;
		CREATE TRIGGER touched AFTER INSERT ON posts BEGIN UPDATE users SET age = CASE WHEN 1 THEN age END; END;
		CREATE VIRTUAL TABLE search USING fts5(body);
		CREATE TABLE "order" (id INTEGER PRIMARY KEY AUTOINCREMENT, note TEXT -- 설명
		);`
	);
	const sql = await schemaSql(record);
	expect(sql).not.toContain('INSERT INTO users');
	expect(sql).not.toContain('search_data');

	const copy = createDatabase({ id: '1', name: 'tester' }, 'exported');
	await migrate(copy, sql);
	const objects = async (of: DbRecord) =>
		(await query(of, { sql: 'SELECT type, name, sql FROM sqlite_schema ORDER BY name', params: {} })).rows;
	expect(await objects(copy)).toEqual(await objects(record));
	expect(await one(copy, 'SELECT count(*) FROM users')).toBe(0);
});

test('the result lists what was created and dropped, including an index lost in a rebuild', async () => {
	const record = await sample('changes');
	await migrate(record, 'CREATE INDEX users_age ON users(age);');
	const script = `${rebuild.replace('PRAGMA foreign_keys=ON;', '')}
		CREATE TABLE tags (name TEXT PRIMARY KEY);
		CREATE VIRTUAL TABLE search USING fts5(body);`;
	const { changes } = await migrate(record, script, true);
	expect(changes.created).toEqual([{ type: 'table', name: 'tags' }, { type: 'table', name: 'search' }]);
	expect(changes.altered).toEqual([{ type: 'table', name: 'users' }]);
	expect(changes.dropped).toEqual([{ type: 'index', name: 'users_age' }]);
});

test('writes sent during a migration wait for it', async () => {
	const record = await sample('busy');
	const work = [
		migrate(record, rebuild),
		...Array.from({ length: 10 }, (_, i) => exec(record, { sql: `INSERT INTO posts VALUES (${i + 10}, 1)`, params: {} }))
	];
	await Promise.all(work);
	expect(await one(record, 'SELECT count(*) FROM posts')).toBe(12);
});

test('only the statements a write may run are accepted', async () => {
	const record = await sample('guarded');
	for (const sql of ['BEGIN; SELECT 1;', 'PRAGMA journal_mode=DELETE;', "ATTACH 'x' AS x;", '-- 주석\nVACUUM;', '  ; '])
		await expect(migrate(record, sql)).rejects.toMatchObject({ status: 400 });
	expect(isForeignKeySwitch('PRAGMA defer_foreign_keys = 1')).toBe(true);
	expect(isForeignKeySwitch('PRAGMA foreign_keys')).toBe(false);
});

test('scripts are split without breaking strings or triggers', () => {
	const trigger = `CREATE TRIGGER t AFTER INSERT ON a BEGIN
  UPDATE a SET v = CASE WHEN new.v > 0 THEN 1 ELSE 0 END;
  DELETE FROM b;
END`;
	expect(splitScript(`-- 머리말\nINSERT INTO a VALUES ('x;y'); ${trigger};\nSELECT 1; -- 끝;`)).toEqual([
		"-- 머리말\nINSERT INTO a VALUES ('x;y')",
		trigger,
		'SELECT 1'
	]);
});
