/* 데이터베이스 구조를 읽어 그 데이터베이스만의 API 문서(OpenAPI)를 만든다. */
import type { Table } from '../db/engine.ts';

/** 문서 화면(Scalar)의 공통 설정. 바깥으로 나가는 기능을 끈다. */
export const SCALAR_OPTIONS = {
	showDeveloperTools: 'never',
	telemetry: false,
	withDefaultFonts: false,
	agent: { disabled: true },
	mcp: { disabled: true }
};

// https://sqlite.org/lang_keywords.html
const KEYWORDS = new Set(
	'abort action add after all alter always analyze and as asc attach autoincrement before begin between by cascade case cast check collate column commit conflict constraint create cross current current_date current_time current_timestamp database default deferrable deferred delete desc detach distinct do drop each else end escape except exclude exclusive exists explain fail filter first following for foreign from full generated glob group groups having if ignore immediate in index indexed initially inner insert instead intersect into is isnull join key last left like limit match materialized natural no not nothing notnull null nulls of offset on or order others outer over partition plan pragma preceding primary query raise range recursive references regexp reindex release rename replace restrict returning right rollback row rows savepoint select set table temp temporary then ties to transaction trigger unbounded union unique update using vacuum values view virtual when where window with without'.split(' ')
);

/** 그대로 쓸 수 없는 이름만 따옴표로 감싼다. */
const quote = (name: string) =>
	/^[A-Za-z_]\w*$/.test(name) && !KEYWORDS.has(name.toLowerCase()) ? name : `"${name.replaceAll('"', '""')}"`;

/** 테이블과 열 이름은 누가 만든 것인지 모르므로, 설명글에서 HTML이나 마크다운으로 읽히지 않게 한다. */
const text = (value: string) =>
	value
		.replace(/\s+/g, ' ')
		.replace(/[\\`*_[\]()#!|~]/g, '\\$&')
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;');

type Column = Table['columns'][number];

function sample(column: Column): string | number {
	const type = column.type.toUpperCase();
	if (type.includes('INT') || type.includes('BOOL')) return 1;
	if (/REAL|FLOA|DOUB|NUM|DEC/.test(type)) return 1.5;
	if (type.includes('DATE') || type.includes('TIME')) return '2026-01-01 09:00:00';
	return '예시';
}

interface Statement {
	sql: string;
	params?: Record<string, string | number>;
}

/** 열마다 겹치지 않는 파라미터 이름을 붙인다. */
function bind(columns: Column[]) {
	const params: Record<string, string | number> = {};
	const names = columns.map((column) => {
		const base = column.name.replace(/[^\p{L}\p{N}_]/gu, '_');
		let name = base;
		for (let n = 2; name in params; n++) name = `${base}_${n}`;
		params[name] = sample(column);
		return name;
	});
	return { params, names };
}

export function tableExamples(table: Table) {
	const from = quote(table.name);
	const keys = table.columns.filter((c) => c.pk).sort((a, b) => a.pk - b.pk);
	const where = (names: string[]) => keys.map((key, i) => `${quote(key.name)} = $${names[i]}`).join(' AND ');
	const reads: Record<string, Statement> = { [`${table.name} 목록`]: { sql: `SELECT * FROM ${from} LIMIT 20` } };
	const writes: Record<string, Statement> = {};

	if (keys.length) {
		const one = bind(keys);
		reads[`${table.name} 하나`] = { sql: `SELECT * FROM ${from} WHERE ${where(one.names)}`, params: one.params };
	}
	if (table.type !== 'table') return { reads, writes };

	// 정수 기본 키 하나는 SQLite가 번호를 매기므로 넣지 않는다.
	const numbered = keys.length === 1 && keys[0].type.toUpperCase() === 'INTEGER';
	const inserted = table.columns.filter((c) => !(numbered && c.pk) && (c.defaultValue === null || c.pk));
	const insert = bind(inserted);
	writes[`${table.name} 추가`] = inserted.length
		? {
				sql: `INSERT INTO ${from} (${inserted.map((c) => quote(c.name)).join(', ')}) VALUES (${insert.names.map((n) => `$${n}`).join(', ')})`,
				params: insert.params
			}
		: { sql: `INSERT INTO ${from} DEFAULT VALUES` };

	if (keys.length) {
		const column = table.columns.find((c) => !c.pk);
		if (column) {
			const update = bind([column, ...keys]);
			const [value, ...names] = update.names;
			writes[`${table.name} 수정`] = { sql: `UPDATE ${from} SET ${quote(column.name)} = $${value} WHERE ${where(names)}`, params: update.params };
		}
		const remove = bind(keys);
		writes[`${table.name} 삭제`] = { sql: `DELETE FROM ${from} WHERE ${where(remove.names)}`, params: remove.params };
	}
	return { reads, writes };
}

function describe(table: Table) {
	const links = new Map(table.foreignKeys.map((f) => [f.from, `${f.table}.${f.to ?? '기본 키'}`]));
	const rows = table.columns.map((c) => {
		const notes = [c.pk ? '기본 키' : '', c.notNull ? '필수' : '', c.defaultValue === null ? '' : `기본값 ${c.defaultValue}`, links.has(c.name) ? `→ ${links.get(c.name)}` : ''];
		return `| ${text(c.name)} | ${text(c.type) || '-'} | ${text(notes.filter(Boolean).join(', ')) || '-'} |`;
	});
	return [`## ${table.type === 'view' ? '뷰' : '테이블'} ${text(table.name)}`, '', '| 열 | 자료형 | 설명 |', '| --- | --- | --- |', ...rows].join('\n');
}

const json = (schema: object, examples?: Record<string, Statement | { statements: Statement[] }>) => ({
	'application/json': {
		schema,
		...(examples && { examples: Object.fromEntries(Object.entries(examples).map(([name, value]) => [name, { summary: name, value }])) })
	}
});

const statement = {
	type: 'object',
	properties: { sql: { type: 'string' }, params: { type: 'object', description: '이름으로 받습니다. $id의 값은 {"id": 1}' } },
	required: ['sql']
};

export function databaseSpec(origin: string, account: string, database: string, tables: Table[]) {
	const base = `/api/${account}/${database}`;
	const reads: Record<string, Statement> = {};
	const writes: Record<string, Statement> = {};
	for (const table of tables) {
		const examples = tableExamples(table);
		Object.assign(reads, examples.reads);
		Object.assign(writes, examples.writes);
	}
	const first = Object.values(writes)[0];
	const post = (summary: string, description: string, schema: object, examples?: Parameters<typeof json>[1]) => ({
		post: {
			summary,
			description,
			security: [{ key: [] }],
			requestBody: { required: true, content: json(schema, examples) },
			responses: { 200: { description: '성공' }, default: { description: '실패하면 { error: { code, message } }' } }
		}
	});
	return {
		openapi: '3.0.3',
		info: {
			title: `${account}/${database}`,
			version: '1',
			description: [
				'키를 `Authorization: Bearer 키` 헤더로 보냅니다. 읽기 키는 `/query`와 `/schema`만, 읽기 및 쓰기 키는 모두 쓸 수 있습니다.',
				'값은 SQL에 이어 붙이지 말고 `params`로 넘기세요. 아래 요청의 예시 목록에서 테이블별 SQL을 고를 수 있습니다.',
				tables.length ? tables.map(describe).join('\n\n') : '아직 테이블이 없습니다.'
			].join('\n\n')
		},
		servers: [{ url: origin }],
		components: { securitySchemes: { key: { type: 'http', scheme: 'bearer' } } },
		paths: {
			[`${base}/query`]: post('읽기 문장 실행', '항상 읽기 전용입니다. `{ columns, rows, ms }`를 돌려줍니다.', statement, reads),
			[`${base}/exec`]: post('쓰기 문장 실행', '`{ changes, lastInsertId }`를 돌려줍니다.', statement, writes),
			[`${base}/batch`]: post(
				'여러 문장을 한 묶음으로 실행',
				'하나라도 실패하면 전부 되돌립니다.',
				{ type: 'object', properties: { statements: { type: 'array', items: statement } }, required: ['statements'] },
				first && { '두 문장': { statements: [first, first] } }
			),
			[`${base}/migrate`]: post(
				'마이그레이션 SQL 적용',
				'여러 문장이 든 SQL을 한 번에 적용합니다. 실패하거나 외래 키 참조가 깨지면 전부 되돌립니다. 같은 SQL을 두 번 보내지 마세요.',
				{ type: 'object', properties: { sql: { type: 'string' } }, required: ['sql'] },
				undefined
			),
			[`${base}/schema`]: {
				get: { summary: '데이터베이스 구조', security: [{ key: [] }], responses: { 200: { description: '`{ tables }`' } } }
			}
		}
	};
}

/** 문서 화면. 구조가 바뀌면 다시 열 때 반영된다. */
export function docsPage(spec: ReturnType<typeof databaseSpec>) {
	// </script>로 빠져나가지 못하게 <를 바꿔 넣는다.
	const config = JSON.stringify({ ...SCALAR_OPTIONS, content: spec }).replaceAll('<', '\\u003c');
	return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${spec.info.title} · API 문서 · dibiBox</title>
<style>body { margin: 0; }</style>
</head>
<body>
<div id="app"></div>
<script src="/vendor/scalar.js"></script>
<script>Scalar.createApiReference('#app', ${config});</script>
</body>
</html>`;
}
