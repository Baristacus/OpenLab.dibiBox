/*
 * 암호 DB.
 *
 * 사용자 SQL은 실제 파일에서 실행하지 않는다. 요청마다 빈 메모리 DB를 만들고 그 사용자의 행만 풀어 넣은 뒤,
 * SQL은 거기서 실행한다. 바뀐 행만 다시 잠가 실제 파일에 쓴다.
 * - 남의 행은 메모리에 올라오지 않으므로 어떤 SQL로도 닿지 않는다.
 * - 실제 파일에 쓰는 것은 dibiBox뿐이라 SQL에 값을 직접 적어도 잠겨서 저장된다.
 * SQL에 쓰인 테이블과, 쓰기라면 연결된 테이블만 푼다.
 * 기존 행을 고치는 문장(UPDATE)이 아니면 SQL이 읽는 열과 UNIQUE 열만 푼다.
 * 로그는 남기지 않는다.
 *
 * 열쇠: 비밀번호로는 로그인과 확인만 하고, SQL은 접속 열쇠(로그인)나 사용자 키(AI 연결)로 실행한다.
 * 어느 쪽도 원본은 저장하지 않고, 그것으로 포장한 데이터 열쇠만 둔다.
 */
import { Database } from 'bun:sqlite';
import { DatabaseSync, constants, type SQLInputValue } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, renameSync, rmSync } from 'node:fs';
import { checkSql } from '../guard/index.ts';
import { lookupHash, open, passwordKey, seal, secretKey } from './crypto.ts';
import { VaultError } from './errors.ts';
import { change, compile, createDisk, createSchema, quote, type Change, type Column, type Layout, type Schema, type TableSpec } from './schema.ts';
import { plan, remember, toStructure } from './structure.ts';

export { VaultError, type Change, type TableSpec };

export type Auth = { token: string } | { apiKey: string };
export interface KeyOptions {
	/** 목록에서 알아보는 이름. 잠가서 저장한다. */
	label?: string;
	/** false면 조회만 한다. */
	write?: boolean;
	/** 만료까지의 날수. 없으면 폐기할 때까지 쓴다. */
	days?: number;
}
type Value = string | number | bigint | Uint8Array | null;
type Row = Record<string, Value>;
type Params = Record<string, string | number | null>;
type Result = { columns: string[]; rows: unknown[][]; changes: number };

export const CHANGED = '_changed';
const MAX_VALUE = 16 * 1024 * 1024;
const MAX_STATEMENTS = 500;
/** 조회 결과의 행 수. 일반 DB와 같다. */
const MAX_ROWS = 10_000;
const DAY = 86_400_000;
/** 접속 열쇠 만료를 늦추는 간격. 요청마다 쓰지 않는다. */
const EXTEND_EVERY = 3_600_000;
const SESSION_DAYS = 14;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const ALLOWED = new Set<number>([
	constants.SQLITE_SELECT,
	constants.SQLITE_READ,
	constants.SQLITE_FUNCTION,
	constants.SQLITE_RECURSIVE,
	constants.SQLITE_INSERT,
	constants.SQLITE_UPDATE,
	constants.SQLITE_DELETE
]);

// 값의 타입을 잃지 않도록 타입 한 글자를 앞에 붙여 잠근다.
function encode(value: Value): Buffer {
	// NULL도 잠근다. 파일의 NULL은 "쓴 적 없는 열"(나중에 더한 열)만 뜻하며, 그때는 기본값을 쓴다.
	if (value === null) return Buffer.from('n');
	if (value instanceof Uint8Array) return Buffer.concat([Buffer.from('b'), value]);
	const tag = typeof value === 'string' ? 't' : typeof value === 'bigint' ? 'i' : 'r';
	return Buffer.from(tag + String(value));
}
function decode(bytes: Buffer): Value {
	const tag = String.fromCharCode(bytes[0]);
	const body = bytes.subarray(1);
	if (tag === 'n') return null;
	if (tag === 'b') return new Uint8Array(body);
	return tag === 't' ? body.toString() : tag === 'i' ? BigInt(body.toString()) : Number(body.toString());
}

interface Unlocked {
	userId: string;
	dataKey: Buffer;
	write: boolean;
}

interface UserRow {
	id: string;
	salt: Uint8Array;
	password_wrap: string;
	recovery_wrap: string;
}

export class Vault {
	private db: Database;
	private secret: Uint8Array;

	private now: () => number;

	private constructor(db: Database, now: () => number) {
		this.db = db;
		this.now = now;
		db.run('PRAGMA busy_timeout = 5000');
		const meta = db.query<{ key: string; value: string }, []>('SELECT key, value FROM _meta').all();
		const get = (key: string) => meta.find((m) => m.key === key)!.value;
		this.secret = Buffer.from(get('secret'), 'base64');
		// 표시가 없는 이전의 DB는 가장 먼저 만든 계정을 마스터로 정한다. id가 UUIDv7이라 만든 순서대로다.
		if (!meta.some((m) => m.key === 'master'))
			db.run("INSERT OR IGNORE INTO _meta SELECT 'master', id FROM _users ORDER BY id LIMIT 1");
		// 이전의 DB에는 사용자 키의 마지막 사용 시각과 다시 보기용 원문이 없다.
		for (const column of ['last_used_at INTEGER', 'sealed TEXT'])
			if (!db.query('SELECT 1 FROM pragma_table_info(\'_api_keys\') WHERE name = ?').get(column.split(' ')[0]))
				try {
					db.run(`ALTER TABLE _api_keys ADD COLUMN ${column}`);
				} catch (error) {
					// 같은 때에 연 다른 실행기가 먼저 넣었다.
					if (!String(error).includes('duplicate column')) throw error;
				}
		// 지운 자리를 0으로 덮는다. 탈퇴한 사람의 암호문과 잠긴 열쇠가 파일에 남지 않게 한다.
		db.run('PRAGMA secure_delete = ON');
		// 이 설정 전에 지운 내용이 남은 파일은 한 번 새로 써서 비운다.
		if (!this.meta('scrubbed'))
			try {
				db.run('VACUUM');
				db.run('PRAGMA wal_checkpoint(TRUNCATE)');
				this.setMeta('scrubbed', '1');
			} catch {
				// 다른 실행기가 쓰는 중이면 다음에 열 때 한다.
			}
	}

	/** 암호 DB를 새로 만든다. 구조는 개발자가 정하며 사용자 SQL로는 바꿀 수 없다. */
	static create(path: string, tables: TableSpec[], now: () => number = Date.now) {
		const schema = createSchema(tables);
		const db = new Database(path, { create: true, strict: true });
		db.transaction(() => {
			db.run('CREATE TABLE _meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
			db.run(
				'CREATE TABLE _users (id TEXT PRIMARY KEY, login_hash TEXT NOT NULL UNIQUE, salt BLOB NOT NULL, password_wrap TEXT NOT NULL, recovery_wrap TEXT NOT NULL)'
			);
			db.run(
				'CREATE TABLE _api_keys (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, wrap TEXT NOT NULL, label TEXT NOT NULL, write INTEGER NOT NULL, expires_at INTEGER, created_at INTEGER NOT NULL, last_used_at INTEGER, sealed TEXT)'
			);
			db.run(
				'CREATE TABLE _sessions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, wrap TEXT NOT NULL, expires_at INTEGER NOT NULL)'
			);
			db.query('INSERT INTO _meta VALUES (?, ?), (?, ?)').run(
				'secret',
				randomBytes(32).toString('base64'),
				'schema',
				JSON.stringify(schema)
			);
			for (const table of schema.tables) for (const sql of createDisk(table)) db.run(sql);
		})();
		chmodSync(path, 0o600);
		// 쓰는 동안에도 조회가 되게 한다. 보조 파일은 본 파일의 권한을 따른다.
		db.run('PRAGMA journal_mode = WAL');
		return new Vault(db, now);
	}

	/** 암호 DB는 첫 사용자와 함께 만든다. 실패하면 파일을 남기지 않는다. */
	static createWithUser(path: string, tables: TableSpec[], login: string, password: string) {
		if (existsSync(path)) throw new VaultError('DATABASE_EXISTS', '같은 이름의 파일이 있습니다.');
		let vault: Vault | undefined;
		try {
			vault = Vault.create(path, tables);
			const user = vault.signup(login, password);
			vault.db.query("INSERT INTO _meta VALUES ('master', ?)").run(user.userId);
			return { ...user, close: () => vault!.close() };
		} catch (error) {
			vault?.close();
			for (const suffix of ['', '-wal', '-shm', '-journal']) rmSync(path + suffix, { force: true });
			throw error;
		}
	}

	static open(path: string, now: () => number = Date.now) {
		return new Vault(new Database(path, { readwrite: true, strict: true }), now);
	}

	close() {
		this.db.close();
	}

	// ── 사용자 ──

	signup(login: string, password: string) {
		this.checkLogin(login);
		checkPassword(password);
		const id = Bun.randomUUIDv7();
		const dataKey = randomBytes(32);
		const salt = randomBytes(16);
		const recovery = randomBytes(32);
		try {
			this.db
				.query('INSERT INTO _users VALUES (?, ?, ?, ?, ?)')
				.run(
					id,
					this.loginHash(login),
					salt,
					seal(passwordKey(password, salt), dataKey, `password:${id}`),
					seal(secretKey(recovery, salt), dataKey, `recovery:${id}`)
				);
		} catch {
			throw new VaultError('LOGIN_TAKEN', '이미 쓰는 아이디입니다.');
		}
		return { userId: id, recoveryKey: recovery.toString('base64url') };
	}

	/**
	 * 현재 비밀번호를 확인하고 바꾼다. 이 로그인만 남기고 다른 로그인은 끊는다.
	 * salt는 복구키 포장에도 쓰여 그대로 두므로 복구키와 사용자 키는 계속 쓴다.
	 */
	changePassword(token: string, password: string, newPassword: string) {
		checkPassword(newPassword);
		const { userId, dataKey } = this.confirm(token, password);
		const { salt } = this.userById(userId)!;
		this.db.transaction(() => {
			this.db
				.query('UPDATE _users SET password_wrap = ? WHERE id = ?')
				.run(seal(passwordKey(newPassword, salt), dataKey, `password:${userId}`), userId);
			this.db.query('DELETE FROM _sessions WHERE user_id = ? AND id <> ?').run(userId, parseSecret('dbxs', token).id);
		}).immediate();
	}

	/** 비밀번호를 확인하고 아이디를 바꾼다. 데이터와 키는 사용자 id에 묶여 있어 그대로다. 마스터 아이디는 고정이다. */
	changeLogin(token: string, password: string, login: string) {
		this.checkLogin(login);
		const { userId } = this.confirm(token, password);
		if (this.isMaster(userId)) throw new VaultError('MASTER_ACCOUNT', '마스터 계정의 아이디는 바꿀 수 없습니다.');
		try {
			this.db.query('UPDATE _users SET login_hash = ? WHERE id = ?').run(this.loginHash(login), userId);
		} catch {
			throw new VaultError('LOGIN_TAKEN', '이미 쓰는 아이디입니다.');
		}
	}

	/** 복구키로 비밀번호를 새로 정한다. 쓴 복구키는 버리고 새로 준다. 로그인은 모두 끊고 사용자 키는 둔다. */
	recover(login: string, recoveryKey: string, newPassword: string, masterOnly = false) {
		checkPassword(newPassword);
		const user = this.findUser(login);
		const dataKey = this.unwrap(
			() => open(secretKey(Buffer.from(recoveryKey, 'base64url'), user!.salt), user!.recovery_wrap, `recovery:${user!.id}`),
			user
		);
		if (masterOnly && !this.isMaster(user!.id)) throw new VaultError('NOT_MASTER', '마스터 계정의 아이디와 복구 키를 넣으세요.');
		const salt = randomBytes(16);
		const recovery = randomBytes(32);
		this.db.transaction(() => {
			this.db
				.query('UPDATE _users SET salt = ?, password_wrap = ?, recovery_wrap = ? WHERE id = ?')
				.run(
					salt,
					seal(passwordKey(newPassword, salt), dataKey, `password:${user!.id}`),
					seal(secretKey(recovery, salt), dataKey, `recovery:${user!.id}`),
					user!.id
				);
			this.db.query('DELETE FROM _sessions WHERE user_id = ?').run(user!.id);
		}).immediate();
		return { recoveryKey: recovery.toString('base64url') };
	}

	/** 아이디와 비밀번호를 확인하고 접속 열쇠를 준다. */
	login(login: string, password: string) {
		const user = this.findUser(login);
		// 없는 아이디도 같은 시간이 걸리게 한다.
		const derived = passwordKey(password, user?.salt ?? new Uint8Array(16));
		const dataKey = this.unwrap(() => open(derived, user!.password_wrap, `password:${user!.id}`), user);
		const { id, secret, text } = newSecret('dbxs');
		const expiresAt = this.now() + this.sessionDays() * DAY;
		this.db.query('DELETE FROM _sessions WHERE expires_at <= ?').run(this.now());
		this.db
			.query('INSERT INTO _sessions VALUES (?, ?, ?, ?)')
			.run(id, user!.id, seal(secretKey(secret, Buffer.from(id)), dataKey, `session:${id}:${user!.id}`), expiresAt);
		return { token: text, expiresAt };
	}

	logout(token: string) {
		this.unlock({ token });
		this.db.query('DELETE FROM _sessions WHERE id = ?').run(parseSecret('dbxs', token).id);
	}

	/** 관리자가 접속 열쇠의 만료 기간을 정한다. 늘리면 이미 발급한 열쇠도 다음에 쓸 때부터 따르고, 줄인 기간은 새 열쇠부터 적용된다. */
	setSessionDays(days: number) {
		checkDays(days);
		this.db.query("INSERT OR REPLACE INTO _meta VALUES ('session_days', ?)").run(String(days));
	}

	/** 사용자 키는 만들 때 한 번만 보여 준다. 로그인한 상태에서 비밀번호를 다시 확인한다. */
	createApiKey(token: string, password: string, { label = '', write = true, days }: KeyOptions = {}) {
		const { userId, dataKey } = this.confirm(token, password);
		if (days !== undefined) checkDays(days);
		if (label.length > 100) throw new VaultError('INVALID_LABEL', '키 이름은 100자까지입니다.');
		const { id, secret, text } = newSecret('dbxk');
		const expiresAt = days === undefined ? null : this.now() + days * DAY;
		// 권한과 만료를 함께 묶어, 파일에서 고치면 풀리지 않게 한다.
		const wrap = seal(secretKey(secret, Buffer.from(id)), dataKey, keyAad(id, userId, write, expiresAt));
		this.db
			.query('INSERT INTO _api_keys (id, user_id, wrap, label, write, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
			.run(id, userId, wrap, seal(dataKey, Buffer.from(label), `label:${id}`), write ? 1 : 0, expiresAt, this.now());
		this.keepKey(userId, dataKey, id, text);
		return { id, key: text, expiresAt };
	}

	/** 접속 열쇠가 아직 쓸 수 있는지 확인한다. 쓰는 것이므로 만료도 늘어난다. */
	me(token: string) {
		const { userId } = this.unlock({ token });
		const { id } = parseSecret('dbxs', token);
		const { expires_at } = this.db.query<{ expires_at: number }, [string]>('SELECT expires_at FROM _sessions WHERE id = ?').get(id)!;
		return { userId, expiresAt: expires_at };
	}

	listKeys(token: string) {
		const { userId, dataKey } = this.unlock({ token });
		return this.db
			.query<{ id: string; label: string; write: number; expires_at: number | null; created_at: number; last_used_at: number | null; revealable: number }, [string]>(
				'SELECT id, label, write, expires_at, created_at, last_used_at, sealed IS NOT NULL AS revealable FROM _api_keys WHERE user_id = ? ORDER BY created_at, id'
			)
			.all(userId)
			.map((k) => ({
				id: k.id,
				label: open(dataKey, k.label, `label:${k.id}`).toString(),
				write: Boolean(k.write),
				expiresAt: k.expires_at,
				createdAt: k.created_at,
				lastUsedAt: k.last_used_at,
				revealable: Boolean(k.revealable)
			}));
	}

	/** 이름, 권한, 만료는 그대로 두고 키만 새로 만든다. 이전 키는 바로 못 쓴다. */
	reissueApiKey(token: string, password: string, id: string) {
		const { userId, dataKey } = this.confirm(token, password);
		const old = this.db
			.query<{ label: string; write: number; expires_at: number | null }, [string, string]>(
				'SELECT label, write, expires_at FROM _api_keys WHERE id = ? AND user_id = ?'
			)
			.get(id, userId);
		if (!old) throw new VaultError('NOT_YOURS', '이 아이디로 발급한 키가 아닙니다.');
		const next = newSecret('dbxk');
		// 권한과 만료는 id와 함께 묶여 있어 새 id로 다시 잠근다.
		const wrap = seal(secretKey(next.secret, Buffer.from(next.id)), dataKey, keyAad(next.id, userId, Boolean(old.write), old.expires_at));
		const label = seal(dataKey, open(dataKey, old.label, `label:${id}`), `label:${next.id}`);
		this.db.transaction(() => {
			this.db.query('DELETE FROM _api_keys WHERE id = ?').run(id);
			this.db
				.query('INSERT INTO _api_keys (id, user_id, wrap, label, write, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
				.run(next.id, userId, wrap, label, old.write, old.expires_at, this.now());
			this.keepKey(userId, dataKey, next.id, next.text);
		}).immediate();
		return { id: next.id, key: next.text };
	}

	/** 마스터의 키만 관리 화면에서 다시 볼 수 있게, 마스터의 열쇠로 잠가 둔다. 회원의 키는 원문을 남기지 않는다. */
	private keepKey(userId: string, dataKey: Buffer, id: string, text: string) {
		if (this.isMaster(userId))
			this.db.query('UPDATE _api_keys SET sealed = ? WHERE id = ?').run(seal(dataKey, Buffer.from(text), `key:${id}`), id);
	}

	revealKey(token: string, id: string) {
		const { userId, dataKey } = this.unlock({ token });
		const found = this.db
			.query<{ sealed: string | null }, [string, string]>('SELECT sealed FROM _api_keys WHERE id = ? AND user_id = ?')
			.get(id, userId);
		if (!found?.sealed) throw new VaultError('NOT_YOURS', '다시 볼 수 없는 키입니다.');
		return open(dataKey, found.sealed, `key:${id}`).toString();
	}

	/** 관리 화면의 MCP용 키는 마스터 계정만 다룬다. */
	requireMaster(token: string) {
		if (!this.isMaster(this.unlock({ token }).userId))
			throw new VaultError('NOT_MASTER', '마스터 계정의 아이디와 비밀번호를 넣으세요.');
	}

	/** 본인의 키만 폐기한다. */
	revokeKey(token: string, id: string) {
		const { userId } = this.unlock({ token });
		return this.db.query('DELETE FROM _api_keys WHERE id = ? AND user_id = ?').run(id, userId).changes > 0;
	}

	/** 복구키를 새로 받는다. 이전 복구키는 쓸 수 없게 된다. */
	reissueRecovery(token: string, password: string) {
		const { userId, dataKey } = this.confirm(token, password);
		const user = this.userById(userId)!;
		const recovery = randomBytes(32);
		this.db
			.query('UPDATE _users SET recovery_wrap = ? WHERE id = ?')
			.run(seal(secretKey(recovery, user.salt), dataKey, `recovery:${userId}`), userId);
		return { recoveryKey: recovery.toString('base64url') };
	}

	withdraw(token: string, password: string) {
		this.removeUser(this.confirm(token, password).userId);
	}

	/** 마스터 계정은 DB를 만들 때의 계정이다. 지울 수 없고, DB를 삭제할 때만 함께 사라진다. */
	private isMaster(userId: string) {
		return this.db.query<{ value: string }, []>("SELECT value FROM _meta WHERE key = 'master'").get()?.value === userId;
	}

	/** 마스터 계정을 뺀 사용자 수 */
	userCount() {
		return this.db
			.query<{ n: number }, []>("SELECT count(*) AS n FROM _users WHERE id NOT IN (SELECT value FROM _meta WHERE key = 'master')")
			.get()!.n;
	}

	/** 삭제하기 전에 맞는 사람인지 확인할 정보. 내용은 열지 않고 행 수만 센다. */
	userInfo(login: string) {
		const user = this.findUser(login);
		if (!user) return null;
		let rows = 0;
		for (const { id } of this.schema().tables)
			rows += this.db.query<{ n: number }, [string]>(`SELECT count(*) AS n FROM t${id} WHERE user_id = ?`).get(user.id)!.n;
		// 사용자 id는 UUIDv7이라 앞 48비트가 만든 시각이다.
		return { createdAt: parseInt(user.id.replaceAll('-', '').slice(0, 12), 16), rows, master: this.isMaster(user.id) };
	}

	/** 관리자 삭제. 아이디를 정확히 알아야 한다. */
	adminDelete(login: string) {
		const user = this.findUser(login);
		if (user) this.removeUser(user.id);
		return Boolean(user);
	}

	// ── 구조 ──

	/** 관리자가 구조를 바꾼다. 하나라도 안 되면 모두 되돌린다. */
	migrate(changes: Change[]) {
		this.db.transaction(() => {
			const removed = this.removedNames();
			this.applyChanges(changes);
			for (const step of changes) remember(removed, step);
			this.setMeta('removed', JSON.stringify([...removed]));
		}).immediate();
	}

	/** 관리자가 API 키로 테이블과 열을 더하는 것을 켜고 끈다. 기본은 꺼짐. */
	setStructureApi(allowed: boolean) {
		this.setMeta('api_structure', allowed ? '1' : '0');
	}

	/** 지금 구조와 API 적용 여부, 적용 기록. */
	structure() {
		return {
			allowed: this.meta('api_structure') === '1',
			tables: toStructure(this.schema()),
			history: JSON.parse(this.meta('structure_log') ?? '[]') as { at: number; changes: Change[] }[]
		};
	}

	/**
	 * 선언한 구조에서 없는 테이블과 열만 만든다. 바꾸기 직전의 파일은 keep에 남긴다.
	 * dryRun이면 실제로 해 본 뒤 되돌린다.
	 */
	applyStructure(tables: unknown, dryRun: boolean, keep: string) {
		const prepare = () => {
			if (this.meta('api_structure') !== '1')
				throw new VaultError('STRUCTURE_DISABLED', '관리 화면의 "API 키" 탭에서 "API로 구조 추가 허용"을 켜야 합니다.');
			return plan(this.schema(), tables, this.removedNames());
		};
		const first = prepare();
		if (!first.changes.length) return { ...first, applied: false };
		const copy = `${keep}.tmp`;
		if (!dryRun) {
			rmSync(copy, { force: true });
			this.db.query('VACUUM INTO ?').run(copy);
			chmodSync(copy, 0o600);
		}
		const rollback = new Error('dryRun');
		let done = first;
		try {
			this.db.transaction(() => {
				// 비교와 적용을 한 트랜잭션에서 해, 서버 여럿이 함께 켜져도 한 번만 만든다.
				done = prepare();
				this.applyChanges(done.changes);
				if (dryRun) throw rollback;
				const history = [...this.structure().history, { at: this.now(), changes: done.changes }];
				this.setMeta('structure_log', JSON.stringify(history.slice(-100)));
			}).immediate();
		} catch (error) {
			if (!dryRun) rmSync(copy, { force: true });
			if (error !== rollback) throw error;
		}
		if (!dryRun) renameSync(copy, keep);
		return { ...done, applied: !dryRun };
	}

	private applyChanges(changes: Change[]) {
		const schema = this.schema();
		for (const step of changes) for (const sql of change(schema, step)) this.db.run(sql);
		compile(schema);
		this.db.query("UPDATE _meta SET value = ? WHERE key = 'schema'").run(JSON.stringify(schema));
	}

	private meta(key: string) {
		return this.db.query<{ value: string }, [string]>('SELECT value FROM _meta WHERE key = ?').get(key)?.value;
	}

	private setMeta(key: string, value: string) {
		this.db.query('INSERT OR REPLACE INTO _meta VALUES (?, ?)').run(key, value);
	}

	private removedNames() {
		return new Set<string>(JSON.parse(this.meta('removed') ?? '[]'));
	}

	/** 사용자 키가 맞는지와 쓸 수 있는지 확인한다. */
	keyInfo(apiKey: string) {
		return { write: this.unlock({ apiKey }).write };
	}

	/** 테이블과 열 이름. 값과 사용자는 담지 않는다. */
	describe() {
		return this.schema().tables.map((table) => ({
			name: table.name,
			columns: table.columns.map(({ name, definition }) => ({ name, definition }))
		}));
	}

	// ── SQL ──

	run(auth: Auth, sql: string, params: Params = {}): Result {
		return this.batch(auth, [{ sql, params }])[0];
	}

	/**
	 * 여러 문장을 한 묶음으로 실행한다. 쓰인 행을 한 번 풀어 차례로 실행하고 마지막에 한 번 저장하며,
	 * 하나라도 실패하면 아무것도 저장하지 않는다.
	 */
	batch(auth: Auth, statements: { sql: string; params?: Params }[]): Result[] {
		if (!statements.length || statements.length > MAX_STATEMENTS)
			throw new VaultError('INVALID_REQUEST', `statements는 1~${MAX_STATEMENTS}개입니다.`);
		// 문장마다 하나씩, 조회와 쓰기만. 구조 변경과 PRAGMA, ATTACH는 아래 authorizer에서도 다시 막힌다.
		for (const { sql } of statements) checkSql(sql, 'write');
		const { userId, dataKey, write } = this.unlock(auth);
		this.db.run(statements.every(({ sql }) => this.isRead(sql)) ? 'BEGIN' : 'BEGIN IMMEDIATE');
		const memory = new DatabaseSync(':memory:');
		try {
			// 구조는 요청마다 같은 트랜잭션에서 읽는다. 다른 연결이 바꾼 구조도 바로 따른다.
			const layouts = compile(this.schema());
			this.prepareMemory(memory, userId, layouts);
			const uses = statements.map(({ sql }) => tablesUsed(memory, sql));
			const writes = new Set(uses.flatMap((use) => [...use.writes]));
			if (writes.size && !write) throw new VaultError('READ_ONLY', '읽기 전용 키입니다.');
			const loaded = needed(layouts, new Set(uses.flatMap((use) => [...use.reads])), writes);
			// 고치는 행은 모든 열을 다시 잠가야 해서 전부 푼다.
			// USING, NATURAL 조인은 읽는 열이 빠짐없이 알려지는지 믿지 않고 전부 푼다.
			const all = uses.some((use) => use.updates) || statements.some(({ sql }) => /\b(using|natural)\b/i.test(sql));
			this.load(memory, userId, dataKey, loaded, all ? null : mergeColumns(uses.map((use) => use.columns)));
			if (writes.size) track(memory, loaded);

			const results = statements.map(({ sql, params = {} }, i) => {
				memory.setAuthorizer((action, table, _column, _database, trigger) => {
					// 바뀐 행 기록은 트리거만 쓴다.
					if (!ALLOWED.has(action) || (table === CHANGED && !trigger?.startsWith('_track_')))
						return constants.SQLITE_DENY;
					return constants.SQLITE_OK;
				});
				const statement = memory.prepare(sql);
				statement.setReadBigInts(true);
				statement.setReturnArrays(true);
				const columns = statement.columns().map((c) => c.name);
				const values = params as Record<string, SQLInputValue>;
				// 조회는 한 행씩 읽어 한도에서 멈춘다. 쓰기의 RETURNING은 일반 DB처럼 제한하지 않는다.
				let rows: Value[][] = [];
				if (uses[i].writes.size) rows = statement.all(values) as unknown as Value[][];
				else
					for (const row of statement.iterate(values)) {
						if (rows.length >= MAX_ROWS) throw new VaultError('TOO_MANY_ROWS', `결과가 ${MAX_ROWS}행을 넘습니다. LIMIT을 쓰세요.`);
						rows.push(row as unknown as Value[]);
					}
				memory.setAuthorizer(null);
				// 이 문장이 직접 바꾼 행 수. 트리거가 바꾼 것은 세지 않는다.
				const changes = uses[i].writes.size ? Number(memory.prepare('SELECT changes() AS n').get()!.n) : 0;
				return { columns, rows: rows.map((row) => row.map(plain)), changes };
			});
			if (writes.size) this.store(memory, userId, dataKey, loaded);
			this.db.run('COMMIT');
			return results;
		} catch (error) {
			if (this.db.inTransaction) this.db.run('ROLLBACK');
			if (error instanceof VaultError) throw error;
			throw new VaultError('SQL_ERROR', (error as Error).message);
		} finally {
			memory.close();
		}
	}

	// ── 안쪽 ──

	private schema(): Schema {
		return JSON.parse(this.db.query<{ value: string }, []>("SELECT value FROM _meta WHERE key = 'schema'").get()!.value);
	}

	private isRead(sql: string) {
		try {
			checkSql(sql, 'read');
			return true;
		} catch {
			return false;
		}
	}

	private prepareMemory(memory: DatabaseSync, userId: string, layouts: Layout[]) {
		// 값 하나의 크기를 묶어, SQL로 만든 거대한 값을 막는다.
		(memory as unknown as { limits: { length: number } }).limits.length = MAX_VALUE;
		// 정렬이나 임시 표가 커져도 평문이 디스크에 내려가지 않게 한다.
		memory.exec('PRAGMA temp_store = MEMORY; PRAGMA foreign_keys = OFF');
		memory.function('uuidv7', () => Bun.randomUUIDv7());
		memory.function('current_user_id', () => userId);
		for (const table of layouts) memory.exec(table.ddl);
	}

	/** wanted가 있으면 거기 있는 열과 UNIQUE 열만 풀고, 나머지에는 SQL이 읽지 않는 자리표(행 id)를 넣는다. */
	private load(
		memory: DatabaseSync,
		userId: string,
		dataKey: Buffer,
		layouts: Layout[],
		wanted: Map<string, Set<string>> | null
	) {
		// 자리표가 CHECK에 걸리지 않게 푸는 동안만 끈다. 저장된 값은 쓸 때 이미 확인했다.
		memory.exec('PRAGMA ignore_check_constraints = ON');
		for (const table of layouts) {
			const unique = wanted && uniqueColumns(memory, table.name);
			const skip = new Set(
				table.columns
					.filter((c) => {
						const name = c.name.toLowerCase();
						return !c.plain && wanted && !wanted.get(table.name.toLowerCase())?.has(name) && !unique!.has(name);
					})
					.map((c) => c.disk)
			);
			const disks = table.columns.filter((c) => !skip.has(c.disk)).map((c) => c.disk);
			const inserts = new Map<string, ReturnType<DatabaseSync['prepare']>>();
			// 암호문을 한꺼번에 읽어 두지 않고 한 행씩 풀어 넣는다.
			const stored = this.db.query<Row, [string]>(`SELECT ${disks.join(', ')} FROM ${table.disk} WHERE user_id = ?`).iterate(userId);
			for (const row of stored) {
				// 쓴 적 없는 열은 빼서 기본값이 들어가게 한다.
				const present = table.columns.filter((c) => skip.has(c.disk) || row[c.disk] !== null);
				const names = present.map((c) => quote(c.name)).join(', ');
				let insert = inserts.get(names);
				if (!insert) {
					insert = memory.prepare(
						`INSERT INTO ${quote(table.name)} (${names}) VALUES (${present.map(() => '?').join(', ')})`
					);
					inserts.set(names, insert);
				}
				insert.run(
					...present.map((c) => {
						if (skip.has(c.disk)) return row.id;
						return c.plain ? row[c.disk] : decode(open(dataKey, row[c.disk] as string, aad(table, c, row.id)));
					})
				);
			}
		}
		memory.exec('PRAGMA ignore_check_constraints = OFF; PRAGMA foreign_keys = ON');
	}

	/** 기록된 행만 다시 잠가 쓴다. 연쇄 삭제 같은 간접 변경도 트리거에 잡힌다. */
	private store(memory: DatabaseSync, userId: string, dataKey: Buffer, layouts: Layout[]) {
		for (const table of layouts) {
			const changed = memory.prepare(`SELECT DISTINCT id FROM ${CHANGED} WHERE name = ?`).all(table.name) as {
				id: string | null;
			}[];
			if (!changed.length) continue;
			// id를 서로 바꾼 경우가 있어, 모두 지운 뒤에 다시 넣는다.
			const remove = this.db.query(`DELETE FROM ${table.disk} WHERE id = ? AND user_id = ?`);
			for (const { id } of changed) remove.run(id, userId);

			const select = memory.prepare(`SELECT * FROM ${quote(table.name)} WHERE id = ?`);
			select.setReadBigInts(true);
			const insert = this.db.query(
				`INSERT INTO ${table.disk} (${table.columns.map((c) => c.disk).join(', ')}) VALUES (${table.columns.map(() => '?').join(', ')})`
			);
			for (const { id } of changed) {
				const row = select.get(id) as Row | undefined;
				if (!row) continue;
				if (!UUID.test(String(id))) throw new VaultError('INVALID_ID', 'id는 UUID여야 합니다. 비워 두면 자동으로 채워집니다.');
				if (row.user_id !== userId) throw new VaultError('NOT_YOURS', 'user_id는 본인만 됩니다.');
				const values = table.columns.map((c) => {
					const value = row[c.name];
					if (!c.plain) return seal(dataKey, encode(value), aad(table, c, id));
					if (value !== null && (typeof value !== 'string' || !UUID.test(value)))
						throw new VaultError('INVALID_LINK', `${c.name}에는 UUID만 넣을 수 있습니다.`);
					return value;
				});
				insert.run(...values);
			}
		}
	}

	private checkLogin(login: string) {
		// 대소문자는 loginHash에서 구분하지 않는다. 만들 때만 확인해, 규칙이 바뀌어도 기존 아이디는 로그인된다.
		if (!/^[A-Za-z0-9_.@+-]{4,}$/.test(login.trim()))
			throw new VaultError('INVALID_LOGIN', '아이디는 영문, 숫자, _ - . @ + 로 4자 이상이어야 합니다.');
	}

	private loginHash(login: string) {
		return lookupHash(this.secret, login.trim().normalize('NFC').toLowerCase());
	}

	private findUser(login: string) {
		return this.db
			.query<UserRow, [string]>('SELECT * FROM _users WHERE login_hash = ?')
			.get(this.loginHash(login));
	}

	/** 아이디가 없는 경우와 열쇠가 틀린 경우를 같은 오류로 알린다. */
	private unwrap(attempt: () => Buffer, found: unknown): Buffer {
		try {
			if (found) return attempt();
		} catch {
			/* 아래에서 알린다. */
		}
		throw new VaultError('AUTH_FAILED', '아이디 또는 열쇠가 맞지 않습니다.');
	}

	private userById(id: string) {
		return this.db.query<UserRow, [string]>('SELECT * FROM _users WHERE id = ?').get(id);
	}

	private sessionDays() {
		const row = this.db.query<{ value: string }, []>("SELECT value FROM _meta WHERE key = 'session_days'").get();
		return row ? Number(row.value) : SESSION_DAYS;
	}

	/** 열쇠가 없거나 틀리거나 만료된 경우를 같은 오류로 알린다. */
	private unlock(auth: Auth): Unlocked {
		if ('apiKey' in auth) {
			const { id, secret } = parseSecret('dbxk', auth.apiKey);
			const found = this.db
				.query<{ user_id: string; wrap: string; write: number; expires_at: number | null }, [string]>(
					'SELECT user_id, wrap, write, expires_at FROM _api_keys WHERE id = ?'
				)
				.get(id);
			const key = found && (found.expires_at === null || found.expires_at > this.now()) ? found : null;
			const dataKey = this.unwrap(
				() =>
					open(
						secretKey(secret, Buffer.from(id)),
						key!.wrap,
						keyAad(id, key!.user_id, Boolean(key!.write), key!.expires_at)
					),
				key
			);
			try {
				// 일반 DB의 키처럼 1분에 한 번만 적는다.
				this.db
					.query('UPDATE _api_keys SET last_used_at = ?1 WHERE id = ?2 AND (last_used_at IS NULL OR last_used_at <= ?1 - 60000)')
					.run(this.now(), id);
			} catch {
				// 다른 쓰기가 오래 잡고 있으면 다음 요청에서 적는다.
			}
			return { userId: key!.user_id, dataKey, write: Boolean(key!.write) };
		}
		const { id, secret } = parseSecret('dbxs', auth.token);
		const found = this.db
			.query<{ user_id: string; wrap: string; expires_at: number }, [string]>(
				'SELECT user_id, wrap, expires_at FROM _sessions WHERE id = ?'
			)
			.get(id);
		const session = found && found.expires_at > this.now() ? found : null;
		// 로그인이 풀린 것은 비밀번호가 틀린 것(AUTH_FAILED)과 구분해, 서비스가 다시 로그인시킬 수 있게 한다.
		let dataKey: Buffer;
		try {
			dataKey = open(secretKey(secret, Buffer.from(id)), session!.wrap, `session:${id}:${session!.user_id}`);
		} catch {
			throw new VaultError('SESSION_EXPIRED', '로그인이 만료되었거나 접속 열쇠가 맞지 않습니다. 다시 로그인하세요.');
		}
		const next = this.now() + this.sessionDays() * DAY;
		if (next - session!.expires_at >= EXTEND_EVERY)
			try {
				this.db.query('UPDATE _sessions SET expires_at = ? WHERE id = ?').run(next, id);
			} catch {
				// 다른 쓰기가 오래 잡고 있으면 다음 요청에서 늦춘다.
			}
		return { userId: session!.user_id, dataKey, write: true };
	}

	/** 로그인한 사용자가 중요한 일을 하기 전에 비밀번호를 다시 확인한다. */
	private confirm(token: string, password: string) {
		const unlocked = this.unlock({ token });
		const user = this.userById(unlocked.userId)!;
		this.unwrap(() => open(passwordKey(password, user.salt), user.password_wrap, `password:${user.id}`), user);
		return unlocked;
	}

	private removeUser(userId: string) {
		if (this.isMaster(userId)) throw new VaultError('MASTER_ACCOUNT', '마스터 계정은 지울 수 없습니다. 데이터베이스를 삭제하면 함께 지워집니다.');
		this.purge(userId);
		// 되돌리기용 사본에서도 지운다. 지우지 못하는 사본은 남기지 않는다.
		for (const suffix of ['.before-migrate', '.before-restore']) {
			const path = this.db.filename + suffix;
			if (!existsSync(path)) continue;
			let copy: Vault | undefined;
			try {
				copy = Vault.open(path, this.now);
				copy.purge(userId);
				copy.close();
			} catch {
				copy?.close();
				rmSync(path, { force: true });
			}
		}
	}

	private purge(userId: string) {
		this.db.transaction(() => {
			for (const { id } of this.schema().tables) this.db.query(`DELETE FROM t${id} WHERE user_id = ?`).run(userId);
			this.db.query('DELETE FROM _api_keys WHERE user_id = ?').run(userId);
			this.db.query('DELETE FROM _sessions WHERE user_id = ?').run(userId);
			this.db.query('DELETE FROM _users WHERE id = ?').run(userId);
		}).immediate();
		// WAL에 남은 지우기 전 내용을 본 파일에 반영하고 비운다.
		this.db.run('PRAGMA wal_checkpoint(TRUNCATE)');
	}
}

/** 메모리 DB에서 바뀐 행의 id를 모은다. */
function track(memory: DatabaseSync, layouts: Layout[]) {
	// REPLACE가 지우는 행에도 삭제 트리거가 돌게 한다.
	memory.exec(`PRAGMA recursive_triggers = ON; CREATE TEMP TABLE ${CHANGED} (name TEXT, id)`);
	layouts.forEach((table, i) => {
		const add = (row: 'OLD' | 'NEW') => `INSERT INTO ${CHANGED} VALUES ('${table.name}', ${row}.id);`;
		for (const [event, body] of [
			['INSERT', add('NEW')],
			['UPDATE', add('OLD') + add('NEW')],
			['DELETE', add('OLD')]
		])
			memory.exec(
				`CREATE TEMP TRIGGER _track_${i}_${event} AFTER ${event} ON ${quote(table.name)} BEGIN ${body} END`
			);
	});
}

/** SQL이 읽고 쓰는 테이블. 행을 풀기 전에 문장을 준비해 보며 SQLite에게 묻는다. */
function tablesUsed(memory: DatabaseSync, sql: string) {
	const reads = new Set<string>();
	const writes = new Set<string>();
	const columns = new Map<string, Set<string>>();
	let updates = false;
	memory.setAuthorizer((action, table, column) => {
		if (!ALLOWED.has(action)) return constants.SQLITE_DENY;
		if (action === constants.SQLITE_READ) {
			const name = String(table).toLowerCase();
			reads.add(name);
			if (!columns.has(name)) columns.set(name, new Set());
			columns.get(name)!.add(String(column).toLowerCase());
		}
		if (action === constants.SQLITE_UPDATE) updates = true;
		if (
			action === constants.SQLITE_INSERT ||
			action === constants.SQLITE_UPDATE ||
			action === constants.SQLITE_DELETE
		)
			writes.add(String(table).toLowerCase());
		return constants.SQLITE_OK;
	});
	memory.prepare(sql);
	memory.setAuthorizer(null);
	// USING, NATURAL 조인은 읽는 테이블을 알려 주지 않아, SQLite가 실제로 여는 테이블도 더한다.
	const roots = new Map(
		(memory.prepare('SELECT rootpage, tbl_name FROM sqlite_schema').all() as { rootpage: number; tbl_name: string }[]).map(
			(r) => [Number(r.rootpage), r.tbl_name.toLowerCase()]
		)
	);
	for (const op of memory.prepare(`EXPLAIN ${sql.replace(/^\s*EXPLAIN(\s+QUERY\s+PLAN)?/i, '')}`).all() as {
		opcode: string;
		p2: number;
	}[]) {
		const name = /^Open(Read|Write)$/.test(op.opcode) ? roots.get(Number(op.p2)) : undefined;
		if (name) reads.add(name);
	}
	return { reads, writes, columns, updates };
}

function mergeColumns(all: Map<string, Set<string>>[]) {
	const merged = new Map<string, Set<string>>();
	for (const columns of all)
		for (const [table, names] of columns) merged.set(table, new Set([...(merged.get(table) ?? []), ...names]));
	return merged;
}

/** UNIQUE는 이미 있는 값과 견줘야 해서 그 열은 늘 푼다. */
function uniqueColumns(memory: DatabaseSync, table: string) {
	const rows = memory
		.prepare('SELECT i.name FROM pragma_index_list(?) l, pragma_index_info(l.name) i WHERE l."unique"')
		.all(table) as { name: string }[];
	return new Set(rows.map((r) => r.name.toLowerCase()));
}

/**
 * 풀어야 하는 테이블. 쓰는 테이블을 가리키는 테이블은 연쇄 삭제 때문에,
 * 쓰기에서 가리키는 쪽 테이블은 연결 확인 때문에 함께 푼다.
 */
function needed(layouts: Layout[], reads: Set<string>, writes: Set<string>) {
	const key = (name: string) => name.toLowerCase();
	const set = new Set([...reads, ...writes]);
	if (writes.size) {
		const affected = new Set(writes);
		for (let size = -1; size !== affected.size; ) {
			size = affected.size;
			for (const t of layouts) if (t.links.some((to) => affected.has(key(to)))) affected.add(key(t.name));
		}
		for (const name of affected) set.add(name);
		for (let size = -1; size !== set.size; ) {
			size = set.size;
			for (const t of layouts) if (set.has(key(t.name))) for (const to of t.links) set.add(key(to));
		}
	}
	return layouts.filter((t) => set.has(key(t.name)));
}

const keyAad = (id: string, userId: string, write: boolean, expiresAt: number | null) =>
	`api:${id}:${userId}:${write ? 'rw' : 'ro'}:${expiresAt ?? ''}`;

function newSecret(prefix: 'dbxk' | 'dbxs') {
	const id = randomBytes(9).toString('base64url');
	const secret = randomBytes(32);
	return { id, secret, text: `${prefix}_${id}.${secret.toString('base64url')}` };
}

/** 모양이 다르면 빈 값을 돌려줘, 없는 열쇠와 같은 길로 거절한다. */
function parseSecret(prefix: 'dbxk' | 'dbxs', text: string) {
	const match = new RegExp(`^${prefix}_([\\w-]+)\\.([\\w-]+)$`).exec(text);
	return { id: match?.[1] ?? '', secret: Buffer.from(match?.[2] ?? '', 'base64url') };
}

function checkDays(days: number) {
	if (!Number.isInteger(days) || days < 1 || days > 3650)
		throw new VaultError('INVALID_DAYS', '기간은 1일에서 3650일까지의 정수입니다.');
}

function checkPassword(password: string) {
	if (password.length < 8 || !/\p{L}/u.test(password) || !/\d/.test(password))
		throw new VaultError('WEAK_PASSWORD', '비밀번호는 숫자와 영문을 넣어 8자 이상이어야 합니다.');
}

const aad = (table: Layout, column: Column, id: Value) => `${table.disk}\0${column.disk}\0${id}`;

function plain(value: Value) {
	if (typeof value !== 'bigint') return value;
	return value >= -9007199254740991n && value <= 9007199254740991n ? Number(value) : String(value);
}
