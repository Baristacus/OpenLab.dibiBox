/*
 * batch는 쓰인 행을 한 번만 풀고 마지막에 한 번만 저장한다.
 * 문장을 하나씩 실행하는 run과 결과가 같은지 같은 파일의 사본에서 견준다.
 */
import { Database } from 'bun:sqlite';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Vault, type Auth, type TableSpec } from './vault.ts';

const dir = mkdtempSync(join(tmpdir(), 'vault-batch-'));
const tables: TableSpec[] = [
	{ name: 'accounts', columns: { title: 'TEXT NOT NULL UNIQUE', note: 'TEXT' } },
	{ name: 'entries', columns: { memo: 'TEXT', amount: 'INTEGER CHECK (amount >= 0)', tag: "TEXT DEFAULT '없음'" }, links: { account_id: 'accounts' } },
	{ name: 'other', columns: { v: 'TEXT' } }
];

let count = 0;
function make() {
	const path = join(dir, `${++count}.db`);
	const vault = Vault.create(path, tables);
	const keys = ['gina', 'hank'].map((login) => {
		vault.signup(login, 'pass-word1');
		const { token } = vault.login(login, 'pass-word1');
		return {
			rw: { apiKey: vault.createApiKey(token, 'pass-word1').key } as Auth,
			ro: { apiKey: vault.createApiKey(token, 'pass-word1', { write: false }).key } as Auth
		};
	});
	return { vault, path, me: keys[0].rw, reader: keys[0].ro, them: keys[1].rw };
}

/** id는 만들 때마다 달라 견주지 않는다. */
const STATE = [
	'SELECT title, note FROM accounts ORDER BY title',
	'SELECT e.memo, e.amount, e.tag, a.title FROM entries e LEFT JOIN accounts a ON a.id = e.account_id ORDER BY 1, 2, 3, 4',
	'SELECT v FROM other ORDER BY v'
];
const state = (vault: Vault, auth: Auth) => STATE.map((sql) => vault.run(auth, sql).rows);
const sql = (text: string, params?: Record<string, string | number | null>) => ({ sql: text, params });

describe('batch', () => {
	let db: ReturnType<typeof make>;
	const batch = (...statements: ReturnType<typeof sql>[]) => db.vault.batch(db.me, statements);
	const rows = (text: string) => db.vault.run(db.me, text).rows;

	beforeAll(() => {
		db = make();
		batch(
			sql("INSERT INTO accounts (title, note) VALUES ('현금', '지갑')"),
			sql("INSERT INTO entries (account_id, memo, amount) SELECT id, '첫', 100 FROM accounts"),
			sql("INSERT INTO other (v) VALUES ('o')")
		);
		db.vault.run(db.them, "INSERT INTO accounts (title) VALUES ('현금')");
	});

	test('뒤 문장은 앞 문장의 결과를 보고, 문장마다 결과를 돌려준다', () => {
		const results = batch(
			sql('INSERT INTO accounts (title) VALUES ($t)', { t: '통장' }),
			sql('INSERT INTO entries (account_id, memo, amount) SELECT id, $m, 5 FROM accounts WHERE title = $t', { m: '둘', t: '통장' }),
			sql('SELECT count(*), sum(amount) FROM entries'),
			sql("UPDATE entries SET amount = amount + 1 WHERE memo = '없는 것'")
		);
		expect(results.map((r) => r.changes)).toEqual([1, 1, 0, 0]);
		expect(results[2]).toMatchObject({ columns: ['count(*)', 'sum(amount)'], rows: [[2, 105]] });
		// 읽지 않은 열은 그대로 남는다.
		expect(rows("SELECT note FROM accounts WHERE title = '현금'")).toEqual([['지갑']]);
		expect(rows("SELECT tag FROM entries WHERE memo = '둘'")).toEqual([['없음']]);
	});

	test.each([
		['SQL 오류', sql('INSERT INTO nowhere VALUES (1)')],
		['UNIQUE', sql("INSERT INTO accounts (title) VALUES ('새것')")],
		['CHECK', sql('UPDATE entries SET amount = -1')],
		['없는 연결', sql("INSERT INTO entries (account_id, memo) VALUES (uuidv7(), 'x')")],
		['구조 변경', sql('DROP TABLE other')],
		['ATTACH', sql("ATTACH ':memory:' AS x")],
		['PRAGMA', sql('PRAGMA foreign_keys = OFF')],
		['트랜잭션 문장', sql('COMMIT')],
		['두 문장', sql('SELECT 1; DELETE FROM other')],
		['남의 이름', sql("UPDATE other SET user_id = 'someone'")],
		['UUID가 아닌 id', sql("INSERT INTO other (id, v) VALUES ('글', 'x')")],
		['UUID가 아닌 연결', sql("UPDATE entries SET account_id = '글'")]
	])('한 문장이라도 안 되면 아무것도 저장하지 않는다: %s', (_, broken) => {
		const before = state(db.vault, db.me);
		expect(() =>
			batch(
				sql("INSERT INTO accounts (title) VALUES ('새것')"),
				sql("DELETE FROM entries WHERE memo = '첫'"),
				sql("UPDATE accounts SET note = '바뀜'"),
				broken
			)
		).toThrow();
		expect(state(db.vault, db.me)).toEqual(before);
	});

	test('읽기 전용 키는 쓰기가 하나라도 있으면 전부 거절한다', () => {
		const before = state(db.vault, db.me);
		expect(db.vault.batch(db.reader, [sql('SELECT 1'), sql('SELECT count(*) FROM other')]).map((r) => r.rows)).toEqual([[[1]], [[1]]]);
		expect(() => db.vault.batch(db.reader, [sql('SELECT 1'), sql('DELETE FROM other')])).toThrow('읽기 전용');
		expect(state(db.vault, db.me)).toEqual(before);
	});

	test('남의 데이터는 보이지도 바뀌지도 않는다', () => {
		const before = state(db.vault, db.them);
		const results = batch(sql('SELECT count(*) FROM accounts'), sql("UPDATE accounts SET note = '내 것'"), sql('DELETE FROM entries'), sql('SELECT count(*) FROM accounts'));
		expect(results[0].rows).toEqual(results[3].rows);
		expect(state(db.vault, db.them)).toEqual(before);
	});

	test('문장 수는 1개에서 500개까지다', () => {
		expect(() => batch()).toThrow('500');
		expect(() => batch(...Array.from({ length: 501 }, () => sql('SELECT 1')))).toThrow('500');
		const many = Array.from({ length: 500 }, (_, i) => sql('INSERT INTO other (v) VALUES ($v)', { v: `n${i}` }));
		expect(batch(...many)).toHaveLength(500);
		expect(rows("SELECT count(*) FROM other WHERE v LIKE 'n%'")).toEqual([[500]]);
	});

	test('조회 결과는 10,000행까지다. 쓰기의 RETURNING은 제한하지 않는다', () => {
		const series = (n: number) => `WITH RECURSIVE s(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM s WHERE i < ${n}) SELECT i FROM s`;
		expect(rows(series(10_000))).toHaveLength(10_000);
		expect(() => rows(series(10_001))).toThrow('10000행');
		expect(() => batch(sql("INSERT INTO other (v) VALUES ('한도')"), sql(series(10_001)))).toThrow('10000행');
		expect(rows("SELECT count(*) FROM other WHERE v = '한도'")).toEqual([[0]]);
		const inserted = db.vault.run(db.me, `INSERT INTO other (v) SELECT 'r' || i FROM (${series(10_001)}) RETURNING v`);
		expect([inserted.rows.length, inserted.changes]).toEqual([10_001, 10_001]);
		db.vault.run(db.me, "DELETE FROM other WHERE v LIKE 'r%'");
	}, 30_000);

	test('파일에는 평문이 없다', () => {
		batch(sql("INSERT INTO other (v) VALUES ('배치-평문금지')"), sql("UPDATE accounts SET note = '배치-평문금지2'"));
		const raw = new Database(db.path);
		const dump = JSON.stringify(
			['t1', 't4', 't9'].map((table) => {
				try {
					return raw.query(`SELECT * FROM ${table}`).all();
				} catch {
					return [];
				}
			})
		);
		const names = raw.query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table'").all();
		const all = JSON.stringify(names.map(({ name }) => raw.query(`SELECT * FROM "${name}"`).all()));
		raw.close();
		expect(dump + all).not.toContain('평문금지');
	});
});

describe('하나씩 실행한 결과와 같다', () => {
	// 같은 씨앗이면 같은 문장이 나와, 실패를 다시 만들 수 있다.
	let seed = 20270102;
	const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
	const pick = <T>(list: T[]) => list[next(list.length)];
	const title = () => pick(['a', 'b', 'c', 'd', 'e']);
	const memo = () => pick(['x', 'y', 'z']);

	const statements = [
		() => sql('INSERT INTO accounts (title, note) VALUES ($t, $n)', { t: title(), n: memo() }),
		() => sql('INSERT OR IGNORE INTO accounts (title) VALUES ($t)', { t: title() }),
		() => sql('INSERT OR REPLACE INTO accounts (title) VALUES ($t)', { t: title() }),
		() => sql('INSERT INTO accounts (title, note) VALUES ($t, $n) ON CONFLICT (title) DO UPDATE SET note = excluded.note', { t: title(), n: memo() }),
		() => sql('UPDATE accounts SET note = $n WHERE title = $t', { t: title(), n: memo() }),
		() => sql('UPDATE OR REPLACE accounts SET title = $n WHERE title = $t', { t: title(), n: title() }),
		() => sql('DELETE FROM accounts WHERE title = $t', { t: title() }),
		() => sql('INSERT INTO entries (account_id, memo, amount) SELECT id, $m, $a FROM accounts WHERE title = $t', { m: memo(), a: next(50), t: title() }),
		() => sql('INSERT INTO entries (memo, amount, tag) VALUES ($m, $a, $g)', { m: memo(), a: next(50), g: pick(['p', 'q', null]) }),
		() => sql('UPDATE entries SET amount = amount + $a WHERE memo = $m', { a: next(9), m: memo() }),
		() => sql('UPDATE entries SET tag = $g WHERE amount > $a', { g: memo(), a: next(50) }),
		() => sql('UPDATE entries SET account_id = (SELECT id FROM accounts WHERE title = $t) WHERE memo = $m', { t: title(), m: memo() }),
		() => sql('DELETE FROM entries WHERE amount < $a', { a: next(15) }),
		() => sql('INSERT INTO other (v) SELECT memo FROM entries WHERE amount > $a', { a: next(60) }),
		() => sql('DELETE FROM other WHERE v = $m', { m: memo() }),
		() => sql('SELECT title FROM accounts ORDER BY title'),
		() => sql('SELECT memo, amount FROM entries ORDER BY 1, 2'),
		() => sql('SELECT a.title, count(e.id), sum(e.amount) FROM accounts a LEFT JOIN entries e ON e.account_id = a.id GROUP BY a.id ORDER BY 1'),
		() => sql('SELECT count(*) FROM other'),
		// 가끔 실패하는 문장
		() => sql('UPDATE entries SET amount = amount - 20 WHERE memo = $m', { m: memo() })
	];

	let db: ReturnType<typeof make>;
	beforeAll(() => {
		db = make();
		db.vault.run(db.them, "INSERT INTO accounts (title) VALUES ('a')");
	});

	test('무작위 묶음 400개', () => {
		let failed = 0;
		for (let round = 0; round < 400; round++) {
			const group = Array.from({ length: 1 + next(8) }, () => pick(statements)());
			const copy = join(dir, `copy-${round}.db`);
			const source = new Database(db.path);
			source.run(`VACUUM INTO '${copy}'`);
			source.close();
			const single = Vault.open(copy);
			const before = state(db.vault, db.me);
			let expected: unknown;
			let error: string | undefined;
			try {
				expected = group.map(({ sql, params }) => single.run(db.me, sql, params));
			} catch (e) {
				error = (e as Error).message;
			}
			const where = `${round}번째 묶음: ${JSON.stringify(group)}`;
			if (error === undefined) {
				expect(db.vault.batch(db.me, group), where).toEqual(expected as never);
				expect(state(db.vault, db.me), where).toEqual(state(single, db.me));
			} else {
				failed++;
				expect(() => db.vault.batch(db.me, group), where).toThrow(error);
				expect(state(db.vault, db.me), where).toEqual(before);
			}
			single.close();
			rmSync(copy);
		}
		// 성공과 실패를 모두 충분히 지나갔는지 확인한다.
		expect(failed).toBeGreaterThan(20);
		expect(failed).toBeLessThan(380);
		expect(state(db.vault, db.them)[0]).toEqual([['a', null]]);
	}, 60_000);
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));
