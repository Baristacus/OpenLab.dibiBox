import { Database, SQLiteError } from 'bun:sqlite';
import { AppError } from '../errors.ts';
import { checkSql, writeNotAllowed, type Mode } from '../guard/index.ts';
import { filePath, touchDatabase, type DbRecord } from './databases.ts';

export type Params = Record<string, string | number | boolean | null>;
export interface Statement {
	sql: string;
	params: Params;
}

const MAX_ROWS = 10_000;
const MAX_BATCH = 500;

export function parseStatement(input: unknown): Statement {
	const { sql, params = {} } = (input ?? {}) as { sql?: unknown; params?: unknown };
	const bad = (message: string) => new AppError(400, 'INVALID_REQUEST', message);
	if (typeof sql !== 'string') throw bad('sql(문자열)이 필요합니다.');
	if (typeof params !== 'object' || params === null || Array.isArray(params))
		throw bad('params는 이름과 값을 담은 객체입니다. 예: {"id": 1}');
	for (const value of Object.values(params)) {
		if (value !== null && !['string', 'number', 'boolean'].includes(typeof value))
			throw bad('params 값은 문자열, 숫자, 참/거짓, null만 됩니다.');
	}
	return { sql, params: params as Params };
}

/** 요청마다 새로 연다. 읽기는 SQLite를 읽기 전용으로 열어 문장 검사에만 기대지 않는다. */
function withDatabase<T>(record: DbRecord, mode: Mode, run: (db: Database) => T): T {
	const path = filePath(record);
	// WAL 모드 데이터베이스는 보조 파일(-wal, -shm)이 없으면 읽기 전용으로 열 수 없다.
	// 읽는 동안 쓰기 연결 하나를 함께 열어 보조 파일을 만들어 둔다. SQL은 읽기 전용 연결에서만 실행한다.
	let keeper: Database | undefined;
	if (mode === 'read') {
		keeper = new Database(path, { readwrite: true });
		keeper.query('SELECT 1 FROM sqlite_schema LIMIT 1').get();
	}
	const db = new Database(path, {
		...(mode === 'read' ? { readonly: true } : { readwrite: true }),
		strict: true
	});
	try {
		db.run('PRAGMA busy_timeout = 5000');
		if (mode === 'write') db.run('PRAGMA foreign_keys = ON');
		return run(db);
	} catch (error) {
		if (error instanceof AppError) throw error;
		if (error instanceof SQLiteError && error.code?.startsWith('SQLITE_READONLY')) throw writeNotAllowed();
		// SQL 오류와 이름 있는 파라미터 누락은 요청한 쪽이 고칠 수 있게 그대로 알려 준다.
		throw new AppError(400, 'SQL_ERROR', error instanceof Error ? error.message : 'SQL 실행에 실패했습니다.');
	} finally {
		db.close();
		keeper?.close();
	}
}

const jsonValue = (value: unknown) =>
	value instanceof Uint8Array ? { $base64: Buffer.from(value).toString('base64') } : value;

export function query(record: DbRecord, { sql, params }: Statement) {
	checkSql(sql, 'read');
	const started = performance.now();
	const result = withDatabase(record, 'read', (db) => {
		const statement = db.prepare(sql);
		try {
			// 한 행씩 읽어, 한도를 넘는 결과를 통째로 메모리에 올리지 않는다.
			let count = 0;
			for (const _ of statement.iterate(params)) {
				if (++count > MAX_ROWS)
					throw new AppError(400, 'TOO_MANY_ROWS', `결과가 ${MAX_ROWS}행을 넘습니다. LIMIT을 쓰세요.`);
			}
			const values = count ? statement.values(params) : [];
			return { columns: statement.columnNames, rows: values.map((row) => row.map(jsonValue)) };
		} finally {
			statement.finalize();
		}
	});
	touchDatabase(record);
	return { ...result, ms: Math.round((performance.now() - started) * 100) / 100 };
}

function runOne(db: Database, { sql, params }: Statement) {
	const statement = db.prepare(sql);
	try {
		const { changes, lastInsertRowid } = statement.run(params);
		return { changes, lastInsertId: Number(lastInsertRowid) };
	} finally {
		statement.finalize();
	}
}

export function exec(record: DbRecord, statement: Statement) {
	checkSql(statement.sql, 'write');
	const result = withDatabase(record, 'write', (db) => runOne(db, statement));
	touchDatabase(record);
	return result;
}

export function batch(record: DbRecord, statements: Statement[]) {
	if (!statements.length || statements.length > MAX_BATCH)
		throw new AppError(400, 'INVALID_REQUEST', `statements는 1~${MAX_BATCH}개입니다.`);
	for (const { sql } of statements) {
		checkSql(sql, 'write');
		if (/^\s*VACUUM\b/i.test(sql)) throw new AppError(400, 'STATEMENT_NOT_ALLOWED', 'VACUUM은 /batch에서 쓸 수 없습니다.');
	}
	const results = withDatabase(record, 'write', (db) => db.transaction(() => statements.map((s) => runOne(db, s)))());
	touchDatabase(record);
	return { results };
}

/** 목록에 보여 줄 테이블 수. 사용으로 치지 않아 마지막 사용 시각은 그대로 둔다. 열 수 없으면 null. */
export function countTables(record: DbRecord): number | null {
	try {
		return withDatabase(record, 'read', (db) => {
			const row = db
				.query(
					`SELECT count(*) AS total FROM sqlite_schema
					 WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'`
				)
				.get() as { total: number };
			return row.total;
		});
	} catch {
		return null;
	}
}

export function schema(record: DbRecord) {
	const tables = withDatabase(record, 'read', (db) => {
		const objects = db
			.query(
				`SELECT type, name, sql FROM sqlite_schema
				 WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY name`
			)
			.all() as { type: string; name: string; sql: string }[];
		return objects.map((object) => ({
			name: object.name,
			type: object.type,
			sql: object.sql,
			columns: db
				.query('SELECT name, type, "notnull" AS "notNull", dflt_value AS defaultValue, pk FROM pragma_table_info($name)')
				.all({ name: object.name }) as { name: string; type: string; notNull: number; defaultValue: string | null; pk: number }[],
			indexes: db.query('SELECT name, "unique" FROM pragma_index_list($name)').all({ name: object.name }),
			foreignKeys: db
				.query('SELECT "from", "table", "to" FROM pragma_foreign_key_list($name)')
				.all({ name: object.name })
		}));
	});
	touchDatabase(record);
	return { tables };
}
