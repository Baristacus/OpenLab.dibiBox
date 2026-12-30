import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkSql } from '../guard/index.ts';
import { createDatabase } from './databases.ts';
import { exec, query, schema } from './engine.ts';
import { createFirstAccount } from '../auth/index.ts';
import { closeSystemDb } from './system.ts';

let dir: string;
let previous: string | undefined;

beforeAll(() => {
	previous = process.env.DIBIBOX_DATA_DIR;
	dir = process.env.DIBIBOX_DATA_DIR = mkdtempSync(join(tmpdir(), 'dibibox-bigint-'));
});
afterAll(() => {
	if (previous === undefined) delete process.env.DIBIBOX_DATA_DIR;
	else process.env.DIBIBOX_DATA_DIR = previous;
	closeSystemDb();
	rmSync(dir, { recursive: true, force: true });
});

test('integers beyond what JSON numbers hold come back as exact strings', async () => {
	const record = createDatabase(await createFirstAccount('tester', 'probe-only-pass-1'), 'main');
	await exec(record, { sql: 'CREATE TABLE t (id INTEGER PRIMARY KEY, small INTEGER, real REAL)', params: {} });
	const written = await exec(record, { sql: 'INSERT INTO t VALUES ($id, 5, 1.5)', params: { id: '9007199254740993' } });
	expect(written).toEqual({ changes: 1, lastInsertId: '9007199254740993' } as never);
	const returned = await exec(record, { sql: 'INSERT INTO t VALUES (-9223372036854775807, 6, 2) RETURNING id, small', params: {} });
	expect(returned).toMatchObject({ changes: 1, rows: [['-9223372036854775807', 6]] });
	const read = await query(record, { sql: 'SELECT id, small, real, count(*) OVER () FROM t ORDER BY id DESC', params: {} });
	expect(read.rows[0]).toEqual(['9007199254740993', 5, 1.5, 2]);
	// 구조 정보의 숫자는 그대로 숫자다.
	expect((await schema(record)).tables[0].columns[0]).toMatchObject({ name: 'id', pk: 1, notNull: 0 });
});

test('variable forms that hide text from the check are refused, strings are left alone', () => {
	for (const sql of ["select $é('), load_extension('x') --'", "select $$('), 1 --'", 'select :가(1)', 'select #a(1)', 'select $a::b', 'select $::a(1)'])
		expect(() => checkSql(sql, 'read')).toThrow('파라미터는');
	for (const sql of ["select '참고:아래(1)'", "select 1 -- $a(", 'select $이름, :id, @x, ?1', "select ':('"])
		expect(() => checkSql(sql, 'read')).not.toThrow();
});
