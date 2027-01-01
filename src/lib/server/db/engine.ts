import { AppError } from '../errors.ts';
import { checkSql, isForeignKeySwitch, splitScript, writeNotAllowed } from '../guard/index.ts';
import { filePath, touchDatabase, type DbRecord } from './databases.ts';
import { runner, type Job } from './runner.ts';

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

type Work = Job extends infer J ? (J extends Job ? Omit<J, 'path'> : never) : never;

/** 실행기에 맡기고, 실패는 요청한 쪽이 고칠 수 있는 오류로 바꾼다. */
async function run<T>(record: DbRecord, work: Work): Promise<T> {
	// 암호 DB의 파일은 vault 모듈만 연다. 여기로 열면 내부 테이블이 드러나거나 깨진다.
	if (record.kind === 'vault')
		throw new AppError(400, 'VAULT_DATABASE', '암호 DB에서는 지원하지 않는 작업입니다.');
	try {
		return await runner.run<T>({ ...work, path: filePath(record) } as Job);
	} catch (error) {
		if (error instanceof AppError) throw error;
		const { code, message } = error as { code?: string; message?: string };
		if (code?.startsWith('SQLITE_READONLY')) throw writeNotAllowed();
		if (code === 'FOREIGN_KEY_BROKEN') throw new AppError(400, code, `${message} 모두 되돌렸습니다.`);
		if (code === 'TOO_MANY_ROWS')
			throw new AppError(400, 'TOO_MANY_ROWS', `결과가 ${MAX_ROWS}행을 넘습니다. LIMIT을 쓰세요.`);
		// SQL 오류와 이름 있는 파라미터 누락은 그대로 알려 준다.
		throw new AppError(400, 'SQL_ERROR', message || 'SQL 실행에 실패했습니다.');
	}
}

const jsonValue = (value: unknown) =>
	value instanceof Uint8Array ? { $base64: Buffer.from(value).toString('base64') } : value;

export async function query(record: DbRecord, { sql, params }: Statement) {
	checkSql(sql, 'read');
	const started = performance.now();
	const { columns, rows } = await run<{ columns: string[]; rows: unknown[][] }>(record, {
		kind: 'query',
		sql,
		params,
		maxRows: MAX_ROWS
	});
	touchDatabase(record);
	const ms = Math.round((performance.now() - started) * 100) / 100;
	return { columns, rows: rows.map((row) => row.map(jsonValue)), ms };
}

/** 행을 돌려주는 문장(RETURNING 등)에는 columns와 rows가 함께 온다. */
type Written = { changes: number; lastInsertId: number; columns?: string[]; rows?: unknown[][] };

const encodeRows = (result: Written) =>
	result.rows ? { ...result, rows: result.rows.map((row) => row.map(jsonValue)) } : result;

export async function exec(record: DbRecord, statement: Statement) {
	checkSql(statement.sql, 'write');
	const [result] = await run<Written[]>(record, { kind: 'write', statements: [statement], transaction: false });
	touchDatabase(record);
	return encodeRows(result);
}

export async function batch(record: DbRecord, statements: Statement[]) {
	if (!statements.length || statements.length > MAX_BATCH)
		throw new AppError(400, 'INVALID_REQUEST', `statements는 1~${MAX_BATCH}개입니다.`);
	for (const { sql } of statements) {
		checkSql(sql, 'write');
		if (/^\s*VACUUM\b/i.test(sql)) throw new AppError(400, 'STATEMENT_NOT_ALLOWED', 'VACUUM은 /batch에서 쓸 수 없습니다.');
	}
	const results = await run<Written[]>(record, { kind: 'write', statements, transaction: true });
	touchDatabase(record);
	return { results: results.map(encodeRows) };
}

/** 마이그레이션 직전 사본. 데이터베이스마다 하나만 두고 덮어쓴다. */
export const beforeMigratePath = (record: DbRecord) => `${filePath(record)}.before-migrate`;

type SchemaObject = { type: string; name: string };
export type SchemaChanges = { created: SchemaObject[]; altered: SchemaObject[]; dropped: SchemaObject[] };

export async function migrate(record: DbRecord, script: string, dryRun = false) {
	const statements = splitScript(script).filter((sql) => !isForeignKeySwitch(sql));
	const bad = (message: string) => new AppError(400, 'INVALID_REQUEST', message);
	if (!statements.length || statements.length > MAX_BATCH) throw bad(`sql에는 문장이 1~${MAX_BATCH}개 있어야 합니다.`);
	for (const sql of statements) {
		checkSql(sql, 'write');
		if (/^(\s|--[^\n]*\n|\/\*[\s\S]*?\*\/)*VACUUM\b/i.test(sql))
			throw new AppError(400, 'STATEMENT_NOT_ALLOWED', 'VACUUM은 마이그레이션에서 쓸 수 없습니다.');
	}
	const result = await run<{ statements: number; changes: SchemaChanges }>(record, {
		kind: 'migrate',
		statements,
		keep: beforeMigratePath(record),
		dryRun
	});
	touchDatabase(record, true);
	return result;
}

/** 목록에 보여 줄 테이블 수. 사용으로 치지 않아 마지막 사용 시각은 그대로 둔다. 열 수 없으면 null. */
export const countTables = (record: DbRecord) => run<number>(record, { kind: 'count' }).catch(() => null);

export interface Table {
	name: string;
	type: string;
	sql: string;
	columns: { name: string; type: string; notNull: number; defaultValue: string | null; pk: number }[];
	indexes: unknown[];
	foreignKeys: { from: string; table: string; to: string | null }[];
}

export async function schema(record: DbRecord) {
	const tables = await run<Table[]>(record, { kind: 'schema' });
	touchDatabase(record);
	return { tables };
}

/**
 * 데이터 없이 구조만 담은 SQL. 빈 데이터베이스의 /migrate에 그대로 넣을 수 있게 테이블, 인덱스, 뷰, 트리거 순서로 둔다.
 * 가상 테이블(FTS 등)이 스스로 만드는 테이블은 담지 않는다.
 */
export async function schemaSql(record: DbRecord) {
	const { rows } = await run<{ rows: [string, string, string][] }>(record, {
		kind: 'query',
		sql: `SELECT type, name, sql FROM sqlite_schema
			WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'
				AND name NOT IN (SELECT name FROM pragma_table_list WHERE schema = 'main' AND type = 'shadow')
			ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'index' THEN 1 WHEN 'view' THEN 2 ELSE 3 END, rowid`,
		params: {},
		maxRows: MAX_ROWS
	});
	touchDatabase(record);

	// 다른 뷰를 읽는 뷰는 그 뷰 뒤에 만들어야 한다. 다시 만든 뷰는 순서가 뒤로 밀려 있을 수 있다.
	const views = rows.filter(([type]) => type === 'view');
	const ordered: typeof views = [];
	const add = (view: (typeof views)[number], seen = new Set<string>()) => {
		const [, name, sql] = view;
		if (ordered.includes(view) || seen.has(name)) return;
		seen.add(name);
		for (const other of views) {
			const word = new RegExp(`(?<![\\p{L}\\p{N}_])${other[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_])`, 'iu');
			if (other !== view && word.test(sql)) add(other, seen);
		}
		ordered.push(view);
	};
	views.forEach((view) => add(view));
	const first = rows.findIndex(([type]) => type === 'view');
	if (first >= 0) rows.splice(first, views.length, ...ordered);

	// 끝이 -- 주석이면 세미콜론이 주석에 묻히지 않게 줄을 바꾼다.
	const statements = rows.map(([, , sql]) => (/--[^\n]*$/.test(sql) ? `${sql}\n;` : `${sql};`));
	return [`-- dibiBox 구조 SQL: ${record.name} (데이터는 없음)`, ...statements].join('\n\n') + '\n';
}
