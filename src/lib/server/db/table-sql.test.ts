import { Database } from 'bun:sqlite';
import { expect, test } from 'bun:test';
import { changeSql, emptyColumn, type Change, type ColumnSpec } from '../../table-sql.ts';
import { checkSql } from '../guard/index.ts';

const column = (name: string, extra: Partial<ColumnSpec> = {}): ColumnSpec => ({ ...emptyColumn(), name, ...extra });

test('every change runs on SQLite, even with awkward names and values', () => {
	const db = new Database(':memory:');
	const run = (change: Change) => {
		const sql = changeSql(change);
		checkSql(sql, 'write');
		db.run(sql);
	};
	const odd = 'my "posts"; DROP TABLE x';
	run({
		kind: 'create',
		table: odd,
		columns: [
			column('id', { type: 'INTEGER', primaryKey: true }),
			column('title', { notNull: true, unique: true }),
			column('note', { defaultValue: "it's; fine" }),
			column('at', { defaultValue: 'current_timestamp' }),
			column('count', { type: 'INTEGER', defaultValue: '0' })
		]
	});
	db.query('INSERT INTO "my ""posts""; DROP TABLE x" (title) VALUES (?)').run('a');
	run({ kind: 'addColumn', table: odd, column: column('order', { notNull: true, defaultValue: '1); --' }) });
	run({ kind: 'renameColumn', table: odd, column: 'order', to: 'select' });
	expect(db.query('SELECT * FROM "my ""posts""; DROP TABLE x"').get()).toMatchObject({ id: 1, note: "it's; fine", count: 0, select: '1); --' });
	run({ kind: 'dropColumn', table: odd, column: 'select' });
	run({ kind: 'renameTable', table: odd, to: 'posts' });
	run({ kind: 'create', table: 'tags', columns: [column('a', { primaryKey: true }), column('b', { primaryKey: true })] });
	run({ kind: 'dropTable', table: 'tags' });
	expect(db.query("SELECT name FROM sqlite_schema WHERE type = 'table'").all()).toEqual([{ name: 'posts' }]);
});

test('invalid changes are refused before running', () => {
	expect(() => changeSql({ kind: 'create', table: '', columns: [column('a')] })).toThrow('테이블 이름');
	expect(() => changeSql({ kind: 'create', table: 't', columns: [] })).toThrow('하나 이상');
	expect(() => changeSql({ kind: 'create', table: 't', columns: [column('a'), column('A')] })).toThrow('같은 이름');
	expect(() => changeSql({ kind: 'create', table: 'sqlite_x', columns: [column('a')] })).toThrow('sqlite_');
	expect(() => changeSql({ kind: 'create', table: 't', columns: [column('a', { type: 'TEXT); DROP TABLE t' })] })).toThrow('타입');
	expect(() => changeSql({ kind: 'addColumn', table: 't', column: column('a', { notNull: true }) })).toThrow('기본값');
	expect(() => changeSql({ kind: 'addColumn', table: 't', column: column('a', { unique: true }) })).toThrow('중복 금지');
});
