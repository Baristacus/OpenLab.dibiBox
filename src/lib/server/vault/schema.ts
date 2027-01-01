/*
 * 암호 DB의 구조. 실제 파일의 표와 열은 바뀌지 않는 내부 번호(t1, c2)를 쓰고 암호문도 그 번호에 묶는다.
 * 그래서 이름을 바꿔도 저장된 값을 다시 잠글 필요가 없다. 관리자는 열쇠가 없어 값을 옮기거나 바꿀 수 없다.
 */
import { Database } from 'bun:sqlite';
import { VaultError } from './errors.ts';

export interface TableSpec {
	name: string;
	/** 잠글 열. { 열 이름: SQLite 열 정의 } 예: { title: 'TEXT NOT NULL' } */
	columns: Record<string, string>;
	/** 다른 테이블의 id를 담는 연결 열(평문). { 열 이름: 테이블 이름 } */
	links?: Record<string, string>;
}

export type Change =
	| { op: 'addTable'; table: TableSpec }
	| { op: 'dropTable'; table: string }
	| { op: 'renameTable'; table: string; to: string }
	| { op: 'addColumn'; table: string; column: string; definition: string }
	| { op: 'dropColumn'; table: string; column: string }
	| { op: 'renameColumn'; table: string; column: string; to: string }
	| { op: 'addLink'; table: string; column: string; to: string };

export interface Schema {
	/** 다음에 쓸 내부 번호. 지운 번호는 다시 쓰지 않는다. */
	next: number;
	tables: {
		id: number;
		name: string;
		columns: { id: number; name: string; definition: string }[];
		links: { id: number; name: string; to: number }[];
	}[];
}

export interface Column {
	name: string;
	/** 실제 파일의 열 이름 */
	disk: string;
	/** 잠그지 않는 열 */
	plain: boolean;
}
export interface Layout {
	name: string;
	disk: string;
	ddl: string;
	columns: Column[];
	/** 연결 열이 가리키는 테이블 이름 */
	links: string[];
}

const NAME = /^[A-Za-z][A-Za-z0-9_]*$/;
// 나중에 더하는 열은 이미 있는 행을 열쇠 없이 확인할 수 없어, 상수 기본값과 NOT NULL만 받는다.
const ADDED =
	/^(TEXT|INTEGER|REAL|BLOB)( NOT NULL)?( DEFAULT (-?\d+(\.\d+)?|'([^']|'')*'))?$/i;

export const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
const invalid = (message: string) => new VaultError('INVALID_SCHEMA', message);

function checkName(name: string) {
	if (!NAME.test(name) || ['id', 'user_id'].includes(name.toLowerCase()) || /^sqlite_/i.test(name))
		throw invalid(`이름을 확인하세요: ${name}`);
}

function findTable(schema: Schema, name: string) {
	const table = schema.tables.find((t) => t.name === name);
	if (!table) throw invalid(`없는 테이블입니다: ${name}`);
	return table;
}

function addTable(schema: Schema, spec: TableSpec) {
	checkName(spec.name);
	const table: Schema['tables'][number] = { id: schema.next++, name: spec.name, columns: [], links: [] };
	schema.tables.push(table);
	for (const [name, definition] of Object.entries(spec.columns)) {
		checkName(name);
		table.columns.push({ id: schema.next++, name, definition });
	}
	return table;
}

function addLink(schema: Schema, table: Schema['tables'][number], name: string, to: string) {
	checkName(name);
	table.links.push({ id: schema.next++, name, to: findTable(schema, to).id });
}

export function createSchema(specs: TableSpec[]): Schema {
	const schema: Schema = { next: 1, tables: [] };
	for (const spec of specs) addTable(schema, spec);
	// 연결은 테이블을 모두 만든 뒤에 건다. 뒤에 나오는 테이블도 가리킬 수 있다.
	specs.forEach((spec, i) => {
		for (const [name, to] of Object.entries(spec.links ?? {})) addLink(schema, schema.tables[i], name, to);
	});
	compile(schema);
	return schema;
}

/** 구조를 바꾸고 실제 파일에 실행할 SQL을 돌려준다. 부르는 쪽이 트랜잭션으로 감싼다. */
export function change(schema: Schema, step: Change): string[] {
	if (step.op === 'addTable') {
		const table = addTable(schema, step.table);
		for (const [name, to] of Object.entries(step.table.links ?? {})) addLink(schema, table, name, to);
		return createDisk(table);
	}
	const table = findTable(schema, step.table);
	const disk = `t${table.id}`;
	switch (step.op) {
		case 'dropTable':
			schema.tables.splice(schema.tables.indexOf(table), 1);
			return [`DROP TABLE ${disk}`];
		case 'renameTable':
			checkName(step.to);
			table.name = step.to;
			return [];
		case 'addColumn': {
			checkName(step.column);
			const definition = step.definition.trim();
			if (!ADDED.test(definition))
				throw invalid('더하는 열은 타입과 NOT NULL, 상수 DEFAULT만 됩니다. 예: TEXT NOT NULL DEFAULT \'\'');
			if (/NOT NULL/i.test(definition.split(/DEFAULT/i)[0]) && !/ DEFAULT /i.test(definition))
				throw invalid('NOT NULL 열에는 DEFAULT가 있어야 합니다.');
			const column = { id: schema.next++, name: step.column, definition };
			table.columns.push(column);
			return [`ALTER TABLE ${disk} ADD COLUMN c${column.id}`];
		}
		case 'addLink': {
			addLink(schema, table, step.column, step.to);
			return [`ALTER TABLE ${disk} ADD COLUMN c${table.links.at(-1)!.id}`];
		}
		case 'dropColumn':
		case 'renameColumn': {
			const list: { id: number; name: string }[] = table.columns.some((c) => c.name === step.column)
				? table.columns
				: table.links;
			const column = list.find((c) => c.name === step.column);
			if (!column) throw invalid(`없는 열입니다: ${step.column}`);
			if (step.op === 'renameColumn') {
				checkName(step.to);
				column.name = step.to;
				return [];
			}
			list.splice(list.indexOf(column), 1);
			return [`ALTER TABLE ${disk} DROP COLUMN c${column.id}`];
		}
	}
}

/** 실제 파일의 표. 암호문에는 CHECK, UNIQUE가 뜻이 없어 제약을 두지 않고 메모리 DB에서 지킨다. */
export function createDisk(table: Schema['tables'][number]): string[] {
	const columns = [...table.links, ...table.columns].map((c) => `, c${c.id}`).join('');
	return [
		`CREATE TABLE t${table.id} (id TEXT PRIMARY KEY, user_id TEXT NOT NULL${columns})`,
		`CREATE INDEX t${table.id}_user ON t${table.id} (user_id)`
	];
}

/** 메모리 DB에 쓸 구조를 만들고, SQLite로 만들어 보며 확인한다. */
export function compile(schema: Schema): Layout[] {
	const probe = new Database(':memory:');
	try {
		return schema.tables.map((table) => {
			const targets = table.links.map((link) => {
				const target = schema.tables.find((t) => t.id === link.to);
				if (!target) throw invalid(`${table.name}.${link.name}이(가) 가리키는 테이블이 없습니다.`);
				return target.name;
			});
			const ddl = `CREATE TABLE ${quote(table.name)} (${[
				'id TEXT PRIMARY KEY NOT NULL DEFAULT (uuidv7())',
				'user_id TEXT NOT NULL DEFAULT (current_user_id())',
				...table.links.map(
					(link, i) => `${quote(link.name)} TEXT REFERENCES ${quote(targets[i])}(id) ON DELETE CASCADE`
				),
				...table.columns.map((c) => `${quote(c.name)} ${c.definition}`)
			].join(', ')})`;
			const columns: Column[] = [
				{ name: 'id', disk: 'id', plain: true },
				{ name: 'user_id', disk: 'user_id', plain: true },
				...table.links.map((c) => ({ name: c.name, disk: `c${c.id}`, plain: true })),
				...table.columns.map((c) => ({ name: c.name, disk: `c${c.id}`, plain: false }))
			];
			try {
				probe.run(ddl);
			} catch (error) {
				throw invalid(`${table.name}: ${(error as Error).message}`);
			}
			// 열 정의에 다른 열, 생성 열, 연결을 끼워 넣지 못하게 만들어진 결과를 확인한다.
			const made = probe.query<{ hidden: number }, []>(`SELECT hidden FROM pragma_table_xinfo(${quote(table.name)})`).all();
			const references = probe.query(`SELECT 1 FROM pragma_foreign_key_list(${quote(table.name)})`).all();
			if (made.length !== columns.length || made.some((c) => c.hidden) || references.length !== table.links.length)
				throw invalid(`${table.name}: 열 정의에는 생성 열, REFERENCES, 열 추가를 넣을 수 없습니다.`);
			return { name: table.name, disk: `t${table.id}`, ddl, columns, links: targets };
		});
	} finally {
		probe.close();
	}
}
