/*
 * API로 하는 "더하기만" 구조 적용. 원하는 구조를 지금 구조와 견줘 없는 테이블과 열만 만든다.
 * 적게 선언한 파일의 남는 것은 두고, 같은 이름에 다른 정의가 있으면 전체를 거절한다.
 * 관리 화면에서 지웠거나 이름을 바꾼 것은 다시 만들지 않는다.
 */
import { VaultError } from './errors.ts';
import type { Change, Schema } from './schema.ts';

export interface Structure {
	[table: string]: { columns?: Record<string, string>; links?: Record<string, string> };
}

const MAX_TABLES = 100;
const MAX_COLUMNS = 100;
const NAME = /^[A-Za-z][A-Za-z0-9_]{0,62}$/;
// 열 정의는 SQL 조각이 섞이지 않게 타입, NOT NULL, UNIQUE, 상수 DEFAULT만 이 순서로 받는다.
const DEFINITION =
	/^\s*(TEXT|INTEGER|REAL|BLOB)(\s+NOT\s+NULL)?(\s+UNIQUE)?(?:\s+DEFAULT\s+(-?\d+(?:\.\d+)?|'(?:[^']|''){0,200}'))?\s*$/i;

const invalid = (message: string) => new VaultError('INVALID_SCHEMA', message);
const conflict = (message: string) => new VaultError('STRUCTURE_CONFLICT', message);
const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

function parse(definition: string) {
	const found = DEFINITION.exec(definition);
	if (!found) return null;
	const [, type, notNull, unique, value] = found;
	return {
		text: `${type.toUpperCase()}${notNull ? ' NOT NULL' : ''}${unique ? ' UNIQUE' : ''}${value === undefined ? '' : ` DEFAULT ${value}`}`,
		notNull: Boolean(notNull),
		unique: Boolean(unique),
		value
	};
}

/** 이름을 확인하고 [이름, 값] 목록으로 만든다. SQLite는 이름의 대소문자를 구분하지 않는다. */
function entries(value: unknown, what: string) {
	if (value === undefined) return [];
	if (!isRecord(value)) throw invalid(`${what}은(는) { 이름: 값 } 모양입니다.`);
	const seen = new Set<string>();
	return Object.entries(value).map(([name, item]) => {
		if (!NAME.test(name) || ['id', 'user_id'].includes(name.toLowerCase()) || /^sqlite_/i.test(name))
			throw invalid(`이름을 확인하세요: ${name}`);
		if (seen.has(name.toLowerCase())) throw invalid(`이름이 겹칩니다: ${name}`);
		seen.add(name.toLowerCase());
		return [name, item] as const;
	});
}

/** 지금 구조에 더할 변경과, 관리 화면에서 지운 이름이라 건너뛴 것. */
export function plan(schema: Schema, desired: unknown, removed: Set<string>) {
	const changes: Change[] = [];
	const links: Change[] = [];
	const skipped: string[] = [];
	const existing = new Map(schema.tables.map((t) => [t.name.toLowerCase(), t]));
	const wanted = entries(desired, 'tables').map(([name, spec]) => {
		if (!isRecord(spec) || Object.keys(spec).some((key) => key !== 'columns' && key !== 'links'))
			throw invalid(`${name}: columns와 links만 쓸 수 있습니다.`);
		return { name, columns: entries(spec.columns, `${name}.columns`), links: entries(spec.links, `${name}.links`) };
	});
	/** 적용한 뒤에 있을 테이블. 소문자 이름으로 실제 이름을 찾는다. */
	const names = new Map(schema.tables.map((t) => [t.name.toLowerCase(), t.name]));
	for (const { name } of wanted) {
		const key = name.toLowerCase();
		const found = existing.get(key);
		if (found && found.name !== name) throw conflict(`대소문자만 다른 테이블이 있습니다: ${found.name}`);
		if (!found && !removed.has(key)) names.set(key, name);
	}
	let total = schema.tables.length;

	for (const { name, columns, links: wantedLinks } of wanted) {
		const key = name.toLowerCase();
		const table = existing.get(key);
		if (!table && removed.has(key)) {
			skipped.push(name);
			continue;
		}
		let count = table ? table.columns.length + table.links.length : 0;
		const taken = (column: string) => {
			const same = (c: { name: string }) => c.name.toLowerCase() === column.toLowerCase();
			return { column: table?.columns.find(same), link: table?.links.find(same) };
		};
		const added: Record<string, string> = {};
		const declared = new Set<string>();
		for (const [column, definition] of columns) {
			declared.add(column.toLowerCase());
			const next = typeof definition === 'string' ? parse(definition) : null;
			if (!next) throw invalid(`${name}.${column}: 타입, NOT NULL, UNIQUE, 상수 DEFAULT만 이 순서로 씁니다.`);
			const current = taken(column);
			if (current.link) throw conflict(`${name}.${column}은(는) 연결 열로 있습니다.`);
			if (current.column) {
				const now = parse(current.column.definition)?.text ?? current.column.definition;
				if (current.column.name !== column || now !== next.text)
					throw conflict(`${name}.${column}의 정의가 다릅니다. 지금: ${current.column.name} ${now}`);
				continue;
			}
			if (removed.has(`${key}.${column.toLowerCase()}`)) {
				skipped.push(`${name}.${column}`);
				continue;
			}
			count++;
			if (!table) added[column] = next.text;
			else {
				if (next.unique) throw invalid(`${name}.${column}: 있는 테이블에는 UNIQUE 열을 더할 수 없습니다.`);
				if (next.notNull && next.value === undefined) throw invalid(`${name}.${column}: 있는 테이블에 더하는 NOT NULL 열에는 DEFAULT가 필요합니다.`);
				changes.push({ op: 'addColumn', table: name, column, definition: next.text });
			}
		}
		if (!table) {
			total++;
			changes.push({ op: 'addTable', table: { name, columns: added } });
		}
		for (const [column, to] of wantedLinks) {
			if (declared.has(column.toLowerCase())) throw invalid(`이름이 겹칩니다: ${name}.${column}`);
			const target = typeof to === 'string' ? names.get(to.toLowerCase()) : undefined;
			const current = taken(column);
			if (current.column) throw conflict(`${name}.${column}은(는) 일반 열로 있습니다.`);
			if (current.link) {
				const now = schema.tables.find((t) => t.id === current.link!.to)!.name;
				if (current.link.name !== column || now !== target) throw conflict(`${name}.${column}은(는) ${now}에 연결돼 있습니다.`);
				continue;
			}
			if (removed.has(`${key}.${column.toLowerCase()}`) || (typeof to === 'string' && removed.has(to.toLowerCase()) && !target)) {
				skipped.push(`${name}.${column}`);
				continue;
			}
			if (!target) throw invalid(`${name}.${column}: 연결할 테이블이 없습니다.`);
			count++;
			links.push({ op: 'addLink', table: name, column, to: target });
		}
		if (count > MAX_COLUMNS) throw invalid(`${name}: 열은 ${MAX_COLUMNS}개까지입니다.`);
	}
	if (total > MAX_TABLES) throw invalid(`테이블은 ${MAX_TABLES}개까지입니다.`);
	// 연결은 테이블을 모두 만든 뒤에 건다. 뒤에 선언한 테이블도 가리킬 수 있다.
	return { changes: [...changes, ...links], skipped };
}

/** 지운 이름 목록을 관리 화면의 변경에 맞춰 고친다. */
export function remember(removed: Set<string>, step: Change) {
	const table = (typeof step.table === 'string' ? step.table : step.table.name).toLowerCase();
	const forget = (name: string) => {
		for (const key of removed) if (key === name || key.startsWith(`${name}.`)) removed.delete(key);
	};
	if (step.op === 'addTable') forget(table);
	if (step.op === 'dropTable') removed.add(table);
	if (step.op === 'renameTable') {
		const to = step.to.toLowerCase();
		const columns = [...removed].filter((key) => key.startsWith(`${table}.`));
		forget(to);
		forget(table);
		for (const key of columns) removed.add(`${to}.${key.slice(table.length + 1)}`);
		if (to !== table) removed.add(table);
	}
	if (step.op === 'addColumn' || step.op === 'addLink') removed.delete(`${table}.${step.column.toLowerCase()}`);
	if (step.op === 'dropColumn') removed.add(`${table}.${step.column.toLowerCase()}`);
	if (step.op === 'renameColumn') {
		removed.delete(`${table}.${step.to.toLowerCase()}`);
		if (step.to.toLowerCase() !== step.column.toLowerCase()) removed.add(`${table}.${step.column.toLowerCase()}`);
	}
}

/** 지금 구조를 선언 파일과 같은 모양으로 만든다. */
export function toStructure(schema: Schema): Structure {
	return Object.fromEntries(
		schema.tables.map((table) => [
			table.name,
			{
				columns: Object.fromEntries(table.columns.map((c) => [c.name, c.definition])),
				links: Object.fromEntries(table.links.map((l) => [l.name, schema.tables.find((t) => t.id === l.to)!.name]))
			}
		])
	);
}
