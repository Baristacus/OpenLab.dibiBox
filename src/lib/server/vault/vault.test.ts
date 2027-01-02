import { Database } from 'bun:sqlite';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Vault, type Auth, type KeyOptions } from './vault.ts';

const issue = (vault: Vault, login: string, password: string, options?: KeyOptions) =>
	vault.createApiKey(vault.login(login, password).token, password, options).key;

const dir = mkdtempSync(join(tmpdir(), 'vault-'));
const path = join(dir, 'test.db');
let vault: Vault;
let alice: Auth;
let bob: Auth;
let aliceRecovery: string;

const SECRET = '비밀메모-절대평문금지';

beforeAll(() => {
	vault = Vault.create(path, [
		{ name: 'accounts', columns: { title: 'TEXT NOT NULL UNIQUE' } },
		{
			name: 'entries',
			columns: { memo: 'TEXT', amount: 'INTEGER CHECK (amount >= 0)', rate: 'REAL', file: 'BLOB' },
			links: { account_id: 'accounts' }
		}
	]);
	aliceRecovery = vault.signup('alice', 'alice-pass1').recoveryKey;
	vault.signup('bobby', 'bobby-pass2');
	alice = { apiKey: issue(vault, 'alice', 'alice-pass1') };
	bob = { apiKey: issue(vault, 'bobby', 'bobby-pass2') };
	vault.run(alice, "INSERT INTO accounts (title) VALUES ('현금')");
	vault.run(alice, `INSERT INTO entries (account_id, memo, amount) SELECT id, '${SECRET}', 1000 FROM accounts`);
	vault.run(alice, "INSERT INTO entries (memo, amount) VALUES ('둘째', 2500)");
	vault.run(bob, "INSERT INTO entries (memo, amount) VALUES ('bob-memo', 7)");
});
afterAll(() => {
	vault.close();
	rmSync(dir, { recursive: true, force: true });
});

const dump = () => readdirSync(dir).map((file) => readFileSync(join(dir, file)).toString('utf8')).join('');
const raw = <T>(sql: string, ...params: string[]) => {
	const db = new Database(path);
	try {
		return db.query<T, string[]>(sql).all(...params);
	} finally {
		db.close();
	}
};

describe('기본 흐름', () => {
	test('잠긴 값으로 정렬, 부분 검색, 합계가 된다', () => {
		expect(vault.run(alice, 'SELECT sum(amount) FROM entries').rows).toEqual([[3500]]);
		expect(vault.run(alice, "SELECT memo FROM entries WHERE memo LIKE '%평문%'").rows).toEqual([[SECRET]]);
		expect(vault.run(alice, 'SELECT amount FROM entries ORDER BY amount DESC').rows).toEqual([[2500], [1000]]);
		expect(
			vault.run(alice, 'SELECT a.title, e.amount FROM entries e JOIN accounts a ON a.id = e.account_id').rows
		).toEqual([['현금', 1000]]);
	});

	test('로그인해 받은 접속 열쇠로 실행된다', () => {
		const auth = { token: vault.login('ALICE', 'alice-pass1').token };
		expect(vault.run(auth, 'SELECT count(*) FROM entries').rows).toEqual([[2]]);
	});

	test('타입이 그대로 돌아온다', () => {
		vault.run(alice, "INSERT INTO entries (memo, amount, rate, file) VALUES ('t', 9223372036854775807, 1.5, x'00ff')");
		const [row] = vault.run(alice, "SELECT amount, rate, file FROM entries WHERE memo = 't'").rows;
		expect(row).toEqual(['9223372036854775807', 1.5, new Uint8Array([0, 255])]);
		vault.run(alice, "DELETE FROM entries WHERE memo = 't'");
	});

	test('제약은 사용자 안에서 지켜지고, 실패하면 아무것도 바뀌지 않는다', () => {
		expect(() => vault.run(alice, "INSERT INTO accounts (title) VALUES ('현금')")).toThrow('UNIQUE');
		expect(() => vault.run(alice, 'UPDATE entries SET amount = -1')).toThrow('CHECK');
		expect(vault.run(alice, 'SELECT sum(amount) FROM entries').rows).toEqual([[3500]]);
		vault.run(bob, "INSERT INTO accounts (title) VALUES ('현금')");
	});

	test('지우면 연결된 행도 지워진다', () => {
		vault.run(alice, "INSERT INTO accounts (title) VALUES ('임시')");
		vault.run(alice, "INSERT INTO entries (account_id, memo) SELECT id, '연결' FROM accounts WHERE title = '임시'");
		vault.run(alice, "DELETE FROM accounts WHERE title = '임시'");
		expect(vault.run(alice, 'SELECT count(*) FROM entries').rows).toEqual([[2]]);
	});
});

describe('평문 차단', () => {
	test('SQL에 값을 직접 적어도 파일에는 평문이 없다', () => {
		vault.run(alice, `UPDATE entries SET memo = memo || '-수정' WHERE amount = 1000`);
		const file = dump();
		for (const word of [SECRET, '둘째', 'bob-memo', '현금', 'alice', 'bobby-pass2', aliceRecovery])
			expect(file).not.toContain(word);
	});

	test('연결 열과 id에 글을 숨겨 넣을 수 없다', () => {
		expect(() => vault.run(alice, "INSERT INTO entries (id, memo) VALUES ('평문', 'x')")).toThrow('UUID');
		expect(() => vault.run(alice, "INSERT INTO entries (account_id) VALUES ('평문')")).toThrow('FOREIGN KEY');
	});
});

describe('사용자 분리', () => {
	test('남의 행은 보이지도 바뀌지도 않는다', () => {
		expect(vault.run(bob, 'SELECT memo FROM entries').rows).toEqual([['bob-memo']]);
		vault.run(bob, 'DELETE FROM entries');
		vault.run(bob, "INSERT INTO entries (memo, amount) VALUES ('bob-memo', 7)");
		expect(vault.run(alice, 'SELECT count(*) FROM entries').rows).toEqual([[2]]);
	});

	test('남의 이름으로 쓸 수 없다', () => {
		const [{ user_id }] = raw<{ user_id: string }>('SELECT user_id FROM t3 LIMIT 1');
		const other = raw<{ id: string }>('SELECT id FROM _users WHERE id <> ?', user_id)[0].id;
		const mine = vault.run(alice, 'SELECT DISTINCT user_id FROM entries').rows[0][0];
		const target = mine === user_id ? other : user_id;
		expect(() => vault.run(alice, `UPDATE entries SET user_id = '${target}'`)).toThrow('본인');
		expect(() => vault.run(alice, `INSERT INTO entries (user_id) VALUES ('${target}')`)).toThrow('본인');
	});

	test('남의 행 id를 알아도 덮어쓸 수 없다', () => {
		const id = vault.run(bob, 'SELECT id FROM entries').rows[0][0] as string;
		expect(() => vault.run(alice, `INSERT OR REPLACE INTO entries (id, memo) VALUES ('${id}', '침입')`)).toThrow();
		expect(vault.run(bob, 'SELECT memo FROM entries').rows).toEqual([['bob-memo']]);
	});

	test.each([
		'SELECT * FROM _users',
		'SELECT * FROM _meta',
		'SELECT * FROM main._api_keys',
		"ATTACH 'x.db' AS x",
		"VACUUM INTO 'leak.db'",
		'VACUUM',
		'PRAGMA temp_store = FILE',
		'PRAGMA writable_schema = ON',
		'CREATE TABLE t (a)',
		'CREATE TEMP TABLE t AS SELECT * FROM entries',
		'DROP TABLE entries',
		'ALTER TABLE entries ADD COLUMN z',
		'SELECT 1; SELECT * FROM _users',
		"SELECT load_extension('x')",
		'BEGIN'
	])('막는다: %s', (sql) => {
		expect(() => vault.run(alice, sql)).toThrow();
	});

	test('파일에서 암호문을 다른 행이나 사용자에게 옮기면 풀리지 않는다', () => {
		const copy = join(dir, 'copy.db');
		const db = new Database(path);
		db.run('VACUUM INTO ?', [copy]);
		db.close();
		const tampered = new Database(copy);
		tampered.run('UPDATE t3 SET c4 = (SELECT c4 FROM t3 ORDER BY id LIMIT 1)');
		tampered.close();
		const other = Vault.open(copy);
		expect(() => other.run(alice, 'SELECT memo FROM entries')).toThrow();
		other.close();
		rmSync(copy);
	});
});

describe('열쇠', () => {
	test('틀린 열쇠와 없는 아이디는 같은 오류다', () => {
		for (const auth of [
			{ token: 'dbxs_aaaa.bbbb' },
			{ token: 'garbage' },
			{ apiKey: 'dbxk_aaaa.bbbb' },
			{ apiKey: 'garbage' }
		] as Auth[])
			expect(() => vault.run(auth, 'SELECT 1')).toThrow('맞지 않습니다');
		for (const [login, password] of [['alice', 'wrong-pass1'], ['nobody', 'alice-pass1']])
			expect(() => vault.login(login, password)).toThrow('맞지 않습니다');
	});

	test('가입 규칙', () => {
		for (const login of ['a#b.c', 'abc', '홍길동님', 'two words'])
			expect(() => vault.signup(login, 'abcd1234')).toThrow('4자');
		expect(() => vault.signup('carol', 'abcdefgh')).toThrow('8자');
		expect(() => vault.signup('Alice', 'abcd1234')).toThrow('이미');
	});

	test('복구키로 비밀번호를 새로 정해도 데이터와 API 키가 그대로다', () => {
		const next = vault.recover('alice', aliceRecovery, 'newpass-99');
		expect(() => vault.login('alice', 'alice-pass1')).toThrow();
		expect(() => vault.recover('alice', aliceRecovery, 'other-pass1')).toThrow();
		expect(vault.run({ token: vault.login('alice', 'newpass-99').token }, 'SELECT count(*) FROM entries').rows).toEqual([[2]]);
		expect(vault.run(alice, 'SELECT count(*) FROM entries').rows).toEqual([[2]]);
		aliceRecovery = next.recoveryKey;
	});

	test('관리자가 아이디로 삭제하면 그 사용자의 것만 모두 사라진다', () => {
		expect(vault.adminDelete('bobby')).toBe(true);
		expect(() => vault.run(bob, 'SELECT 1')).toThrow();
		expect(raw<{ n: number }>('SELECT count(*) AS n FROM t3')).toEqual([{ n: 2 }]);
		expect(raw<{ n: number }>('SELECT count(*) AS n FROM _users')).toEqual([{ n: 1 }]);
	});
});

describe('구조 바꾸기', () => {
	let own: Vault;
	let me: Auth;
	const file = () => join(dir, 'migrate.db');
	const rows = (sql: string) => own.run(me, sql).rows;

	beforeAll(() => {
		own = Vault.create(file(), [
			{ name: 'shops', columns: { name: 'TEXT' } },
			{ name: 'sales', columns: { item: 'TEXT', price: 'INTEGER' }, links: { shop_id: 'shops' } }
		]);
		own.signup('dana', 'dana-pass1');
		me = { apiKey: issue(own, 'dana', 'dana-pass1') };
		rows("INSERT INTO shops (name) VALUES ('가게')");
		rows("INSERT INTO sales (shop_id, item, price) SELECT id, '원두', 100 FROM shops");
		rows("INSERT INTO sales (item, price) VALUES (NULL, NULL)");
	});
	afterAll(() => own.close());

	test('이름을 바꿔도 값이 풀린다', () => {
		own.migrate([
			{ op: 'renameTable', table: 'sales', to: 'orders' },
			{ op: 'renameTable', table: 'shops', to: 'stores' },
			{ op: 'renameColumn', table: 'orders', column: 'item', to: 'product' },
			{ op: 'renameColumn', table: 'orders', column: 'shop_id', to: 'store_id' }
		]);
		expect(rows('SELECT o.product, s.name FROM orders o JOIN stores s ON s.id = o.store_id')).toEqual([['원두', '가게']]);
	});

	test('더한 열은 기본값이 보이고, 직접 넣은 NULL은 NULL이다', () => {
		own.migrate([
			{ op: 'addColumn', table: 'orders', column: 'memo', definition: "TEXT NOT NULL DEFAULT '없음'" },
			{ op: 'addColumn', table: 'orders', column: 'tip', definition: 'INTEGER DEFAULT 5' }
		]);
		expect(rows('SELECT memo, tip FROM orders')).toEqual([['없음', 5], ['없음', 5]]);
		rows("UPDATE orders SET tip = NULL WHERE product = '원두'");
		expect(rows('SELECT tip FROM orders ORDER BY tip')).toEqual([[null], [5]]);
		expect(rows('SELECT product FROM orders WHERE price IS NULL')).toEqual([[null]]);
	});

	test('열과 테이블을 더하고 지운다', () => {
		own.migrate([
			{ op: 'addTable', table: { name: 'tags', columns: { label: 'TEXT' }, links: { order_id: 'orders' } } },
			{ op: 'dropColumn', table: 'orders', column: 'memo' }
		]);
		rows("INSERT INTO tags (order_id, label) SELECT id, 'x' FROM orders");
		expect(() => rows('SELECT memo FROM orders')).toThrow();
		own.migrate([{ op: 'dropTable', table: 'tags' }]);
		expect(() => rows('SELECT * FROM tags')).toThrow();
	});

	test.each([
		[{ op: 'addColumn', table: 'orders', column: 'a', definition: 'TEXT NOT NULL' }],
		[{ op: 'addColumn', table: 'orders', column: 'a', definition: 'TEXT UNIQUE' }],
		[{ op: 'addColumn', table: 'orders', column: 'a', definition: "TEXT DEFAULT (datetime('now'))" }],
		[{ op: 'addColumn', table: 'orders', column: 'price', definition: 'TEXT' }],
		[{ op: 'addTable', table: { name: 't', columns: { a: 'TEXT, b TEXT' } } }],
		[{ op: 'addTable', table: { name: 't', columns: { a: 'TEXT REFERENCES orders(id)' } } }],
		[{ op: 'addTable', table: { name: 't', columns: { a: 'TEXT GENERATED ALWAYS AS (id)' } } }],
		[{ op: 'dropTable', table: 'stores' }]
	] as const)('거절하고 그대로 둔다: %o', (step) => {
		expect(() => own.migrate([{ op: 'renameColumn', table: 'orders', column: 'price', to: 'price' }, step as never])).toThrow();
		expect(rows('SELECT count(*) FROM orders')).toEqual([[2]]);
	});
});

describe('필요한 테이블만 풀기', () => {
	let own: Vault;
	let me: Auth;
	const file = () => join(dir, 'partial.db');
	const rows = (sql: string) => own.run(me, sql).rows;

	beforeAll(() => {
		own = Vault.create(file(), [
			{ name: 'a', columns: { v: 'TEXT' } },
			{ name: 'b', columns: { v: 'TEXT' }, links: { a_id: 'a' } },
			{ name: 'c', columns: { v: 'TEXT' }, links: { b_id: 'b' } },
			{ name: 'other', columns: { v: 'TEXT' } }
		]);
		own.signup('erin', 'erin-pass1');
		me = { apiKey: issue(own, 'erin', 'erin-pass1') };
		rows("INSERT INTO a (v) VALUES ('a')");
		rows("INSERT INTO b (a_id, v) SELECT id, 'b' FROM a");
		rows("INSERT INTO c (b_id, v) SELECT id, 'c' FROM b");
		rows("INSERT INTO other (v) VALUES ('o')");
		// 풀면 실패하게 망가뜨려, 풀지 않는지 확인한다.
		const db = new Database(file());
		db.run("UPDATE t7 SET c8 = 'dbxe1:AAAA'");
		db.close();
	});
	afterAll(() => own.close());

	test('쓰이지 않은 테이블은 풀지 않는다', () => {
		expect(() => rows('SELECT * FROM other')).toThrow();
		expect(rows('SELECT count(*) FROM c')).toEqual([[1]]);
		expect(rows('SELECT b.v FROM B b WHERE EXISTS (SELECT 1 FROM c WHERE c.b_id = b.id)')).toEqual([['b']]);
		rows("UPDATE b SET v = 'b2'");
		rows("INSERT INTO c (b_id, v) SELECT id, 'c2' FROM b");
	});

	test('부모를 지우면 문장에 없는 자식과 손자도 지워진다', () => {
		rows('DELETE FROM a');
		expect(rows('SELECT count(*) FROM b')).toEqual([[0]]);
		expect(rows('SELECT count(*) FROM c')).toEqual([[0]]);
	});
});

describe('바뀐 행 기록', () => {
	let own: Vault;
	let me: Auth;
	const rows = (sql: string) => own.run(me, sql).rows;

	beforeAll(() => {
		own = Vault.create(join(dir, 'track.db'), [{ name: 'items', columns: { code: 'TEXT UNIQUE', qty: 'INTEGER' } }]);
		own.signup('finn', 'finn-pass1');
		me = { apiKey: issue(own, 'finn', 'finn-pass1') };
		rows("INSERT INTO items (code, qty) VALUES ('a', 1), ('b', 2)");
	});
	afterAll(() => own.close());

	test('REPLACE가 다른 id의 행을 지우면 파일에서도 지워진다', () => {
		rows("INSERT OR REPLACE INTO items (code, qty) VALUES ('a', 10)");
		rows("UPDATE OR REPLACE items SET code = 'b' WHERE code = 'a'");
		expect(rows('SELECT code, qty FROM items')).toEqual([['b', 10]]);
	});

	test('upsert와 id 바꾸기', () => {
		rows("INSERT INTO items (code, qty) VALUES ('b', 1) ON CONFLICT (code) DO UPDATE SET qty = qty + excluded.qty");
		rows('UPDATE items SET id = uuidv7()');
		expect(rows('SELECT code, qty FROM items')).toEqual([['b', 11]]);
	});

	test.each(['DELETE FROM _changed', "INSERT INTO _changed VALUES ('items', 'x')", 'SELECT * FROM _changed'])(
		'기록 표에는 손댈 수 없다: %s',
		(sql) => {
			expect(() => rows(sql)).toThrow();
		}
	);
});

describe('필요한 열만 풀기', () => {
	let own: Vault;
	let me: Auth;
	const file = () => join(dir, 'columns.db');
	const rows = (sql: string) => own.run(me, sql).rows;

	beforeAll(() => {
		own = Vault.create(file(), [
			{ name: 'groups', columns: { title: 'TEXT NOT NULL' } },
			{
				name: 'items',
				columns: {
					title: 'TEXT NOT NULL',
					code: 'TEXT NOT NULL UNIQUE COLLATE NOCASE',
					qty: 'INTEGER NOT NULL CHECK (qty > 0)',
					secret: 'TEXT'
				},
				links: { group_id: 'groups' }
			}
		]);
		own.signup('gina', 'gina-pass1');
		me = { apiKey: issue(own, 'gina', 'gina-pass1') };
		rows("INSERT INTO groups (title) VALUES ('g')");
		rows("INSERT INTO items (group_id, title, code, qty, secret) SELECT id, 'g', 'A1', 3, 's1' FROM groups");
		rows("INSERT INTO items (title, code, qty) VALUES ('n', 'B2', 5)");
	});
	afterAll(() => own.close());

	test.each([
		['SELECT count(*) FROM items', [[2]]],
		['SELECT sum(qty) FROM items', [[8]]],
		["SELECT qty FROM items WHERE code = 'a1'", [[3]]],
		['SELECT i.qty FROM items i ORDER BY i.secret DESC', [[3], [5]]],
		['SELECT qty FROM items GROUP BY secret ORDER BY 1', [[3], [5]]],
		['SELECT i.qty FROM items i JOIN groups g USING (title)', [[3]]],
		['SELECT i.qty FROM items i NATURAL JOIN (SELECT title FROM groups)', [[3]]],
		['SELECT qty FROM items WHERE title IN (SELECT title FROM groups)', [[3]]],
		['WITH w AS (SELECT * FROM items) SELECT secret FROM w ORDER BY qty', [['s1'], [null]]],
		['SELECT qty, rank() OVER (ORDER BY secret) FROM items ORDER BY qty', [[3, 2], [5, 1]]]
	] as [string, unknown[][]][])('값이 맞다: %s', (sql, expected) => {
		expect(rows(sql)).toEqual(expected as never);
	});

	test('읽지 않는 열은 풀지 않는다', () => {
		const copy = join(dir, 'columns-copy.db');
		const db = new Database(file());
		db.run('VACUUM INTO ?', [copy]);
		db.close();
		const broken = new Database(copy);
		const secret = JSON.parse(
			broken.query<{ value: string }, []>("SELECT value FROM _meta WHERE key = 'schema'").get()!.value
		).tables[1].columns[3].id;
		const items = JSON.parse(
			broken.query<{ value: string }, []>("SELECT value FROM _meta WHERE key = 'schema'").get()!.value
		).tables[1].id;
		broken.run(`UPDATE t${items} SET c${secret} = 'dbxe1:AAAA'`);
		broken.close();
		const other = Vault.open(copy);
		expect(other.run(me, 'SELECT sum(qty) FROM items').rows).toEqual([[8]]);
		other.run(me, "INSERT INTO items (title, code, qty) VALUES ('z', 'C3', 1)");
		expect(() => other.run(me, 'SELECT secret FROM items')).toThrow();
		other.close();
		rmSync(copy);
	});

	test('넣기와 지우기 뒤에도 다른 열의 값은 그대로이고, 제약은 지켜진다', () => {
		expect(() => rows("INSERT INTO items (title, code, qty) VALUES ('x', 'a1', 1)")).toThrow('UNIQUE');
		expect(() => rows("INSERT INTO items (title, code, qty) VALUES ('x', 'X9', 0)")).toThrow('CHECK');
		rows("INSERT INTO items (title, code, qty) VALUES ('c', 'C3', 7)");
		rows("DELETE FROM items WHERE code = 'C3'");
		rows("INSERT OR REPLACE INTO items (title, code, qty) VALUES ('r', 'b2', 6)");
		expect(rows('SELECT title, code, qty, secret FROM items ORDER BY code')).toEqual([
			['g', 'A1', 3, 's1'],
			['r', 'b2', 6, null]
		]);
	});
});

test('USING 조인에만 쓰인 테이블도 푼다', () => {
	const own = Vault.create(join(dir, 'using.db'), [
		{ name: 'x', columns: { t: 'TEXT', n: 'INTEGER' } },
		{ name: 'y', columns: { t: 'TEXT' } }
	]);
	own.signup('hana', 'hana-pass1');
	const me = { apiKey: issue(own, 'hana', 'hana-pass1') };
	own.run(me, "INSERT INTO x (t, n) VALUES ('k', 1)");
	own.run(me, "INSERT INTO y (t) VALUES ('k')");
	for (const sql of ['SELECT x.n FROM x JOIN y USING (t)', 'select x.n from x natural join (select t from y)', '-- 주석\nSELECT x.n FROM x JOIN y USING (t)'])
		expect(own.run(me, sql).rows).toEqual([[1]]);
	own.close();
});

describe('접속 열쇠와 사용자 키', () => {
	const DAY = 86_400_000;
	let now = 1_000_000_000_000;
	let own: Vault;
	const file = () => join(dir, 'keys.db');
	const login = () => own.login('iris', 'iris-pass1').token;
	const count = (auth: Auth) => own.run(auth, 'SELECT count(*) FROM notes').rows[0][0];

	beforeAll(() => {
		own = Vault.create(file(), [{ name: 'notes', columns: { body: 'TEXT' } }], () => now);
		own.signup('iris', 'iris-pass1');
		own.signup('junho', 'junn-pass1');
	});
	afterAll(() => own.close());

	test('쓰는 동안 늘어나고, 14일 동안 안 쓰면 끝난다', () => {
		const token = login();
		now += 13 * DAY;
		expect(count({ token })).toBe(0);
		now += 13 * DAY;
		expect(count({ token })).toBe(0);
		now += 14 * DAY;
		expect(() => count({ token })).toThrow('맞지 않습니다');
	});

	test('만료 기간을 바꿀 수 있고, 로그아웃하면 끝난다', () => {
		own.setSessionDays(1);
		const token = login();
		now += DAY;
		expect(() => count({ token })).toThrow();
		own.setSessionDays(14);
		const other = login();
		own.logout(other);
		expect(() => count({ token: other })).toThrow();
		expect(() => own.setSessionDays(0)).toThrow('기간');
	});

	test('읽기 전용 키는 조회만 한다', () => {
		const apiKey = own.createApiKey(login(), 'iris-pass1', { write: false }).key;
		expect(count({ apiKey })).toBe(0);
		for (const sql of [
			"INSERT INTO notes (body) VALUES ('x')",
			"UPDATE notes SET body = 'x'",
			'DELETE FROM notes',
			"WITH w AS (SELECT 1) INSERT INTO notes (body) VALUES ('x')",
			"REPLACE INTO notes (body) VALUES ('x')"
		])
			expect(() => own.run({ apiKey }, sql)).toThrow('읽기 전용');
		expect(count({ apiKey })).toBe(0);
	});

	test('파일에서 권한이나 만료를 고치면 키가 풀리지 않는다', () => {
		const made = own.createApiKey(login(), 'iris-pass1', { write: false, days: 1 });
		const db = new Database(file());
		db.query('UPDATE _api_keys SET write = 1 WHERE id = ?').run(made.id);
		expect(() => count({ apiKey: made.key })).toThrow();
		db.query('UPDATE _api_keys SET write = 0, expires_at = NULL WHERE id = ?').run(made.id);
		expect(() => count({ apiKey: made.key })).toThrow();
		db.close();
	});

	test('기간을 정한 키는 만료되고, 정하지 않으면 계속 쓴다', () => {
		const token = login();
		const short = own.createApiKey(token, 'iris-pass1', { days: 7 }).key;
		const forever = own.createApiKey(token, 'iris-pass1').key;
		now += 400 * DAY;
		expect(() => count({ apiKey: short })).toThrow();
		expect(count({ apiKey: forever })).toBe(0);
	});

	test('키 이름은 잠겨 저장되고, 남의 키는 보거나 폐기할 수 없다', () => {
		const token = login();
		const made = own.createApiKey(token, 'iris-pass1', { label: '내 노트북 AI' });
		expect(own.listKeys(token).find((k) => k.id === made.id)?.label).toBe('내 노트북 AI');
		expect(readFileSync(file()).toString('utf8')).not.toContain('내 노트북 AI');
		const jun = own.login('junho', 'junn-pass1').token;
		expect(own.listKeys(jun)).toEqual([]);
		expect(own.revokeKey(jun, made.id)).toBe(false);
		expect(own.revokeKey(token, made.id)).toBe(true);
		expect(() => count({ apiKey: made.key })).toThrow();
	});

	test('키 발급, 복구 키 재발급, 탈퇴는 접속 열쇠와 비밀번호가 모두 필요하다', () => {
		const token = login();
		const apiKey = own.createApiKey(token, 'iris-pass1').key;
		expect(() => own.createApiKey(token, 'wrong-pass1')).toThrow();
		expect(() => own.createApiKey(apiKey, 'iris-pass1')).toThrow();
		expect(() => own.reissueRecovery(token, 'wrong-pass1')).toThrow();
		expect(() => own.withdraw(token, 'wrong-pass1')).toThrow();
	});

	test('복구하면 이전 로그인은 끊기고 사용자 키는 남는다. 재발급한 복구 키만 쓴다', () => {
		const token = login();
		const apiKey = own.createApiKey(token, 'iris-pass1').key;
		const first = own.reissueRecovery(token, 'iris-pass1').recoveryKey;
		const second = own.reissueRecovery(token, 'iris-pass1').recoveryKey;
		expect(() => own.recover('iris', first, 'iris-pass2')).toThrow();
		own.recover('iris', second, 'iris-pass2');
		expect(() => count({ token })).toThrow();
		expect(count({ apiKey })).toBe(0);
		const next = own.login('iris', 'iris-pass2').token;
		own.withdraw(next, 'iris-pass2');
		expect(() => count({ apiKey })).toThrow();
		expect(() => count({ token: next })).toThrow();
	});
});

describe('지운 데이터', () => {
	test('탈퇴한 사람의 암호문과 잠긴 열쇠는 파일과 되돌리기 사본에 남지 않는다', () => {
		const folder = mkdtempSync(join(tmpdir(), 'vault-purge-'));
		const file = join(folder, 'purge.db');
		const own = Vault.create(file, [{ name: 'notes', columns: { body: 'TEXT' } }]);
		own.signup('owner', 'owner-pass1');
		own.signup('leaver', 'leaver-pass1');
		const key: Auth = { apiKey: issue(own, 'leaver', 'leaver-pass1') };
		for (let i = 0; i < 50; i++) own.run(key, `INSERT INTO notes (body) VALUES ('${'x'.repeat(500)}')`);
		const token = own.login('leaver', 'leaver-pass1').token;

		const db = new Database(file);
		const row = db.query('SELECT u.password_wrap AS wrap, n.c2 AS cell FROM t1 n JOIN _users u ON u.id = n.user_id LIMIT 1').get() as Record<string, string>;
		db.run('VACUUM INTO ?', [`${file}.before-migrate`]);
		db.close();
		const left = () =>
			readdirSync(folder).some((name) => {
				const text = readFileSync(join(folder, name)).toString('latin1');
				return text.includes(row.wrap) || text.includes(row.cell);
			});
		expect(left()).toBe(true);

		own.withdraw(token, 'leaver-pass1');
		expect(left()).toBe(false);
		own.close();
		rmSync(folder, { recursive: true, force: true });
	});
});
