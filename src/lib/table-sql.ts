/*
 * 테이블 관리 화면이 만드는 SQL. 화면의 미리보기와 서버의 실행이 같은 함수를 써서, 보여 준 문장이 그대로 실행된다.
 */

export const COLUMN_TYPES = [
	['TEXT', '글 (TEXT)'],
	['INTEGER', '정수 (INTEGER)'],
	['REAL', '실수 (REAL)'],
	['NUMERIC', '숫자 (NUMERIC)'],
	['BLOB', '바이너리 (BLOB)']
] as const;

export interface ColumnSpec {
	name: string;
	type: string;
	primaryKey: boolean;
	notNull: boolean;
	unique: boolean;
	/** 비우면 기본값 없음 */
	defaultValue: string;
}

export type Change =
	| { kind: 'create'; table: string; columns: ColumnSpec[] }
	| { kind: 'renameTable'; table: string; to: string }
	| { kind: 'dropTable'; table: string; view?: boolean }
	| { kind: 'addColumn'; table: string; column: ColumnSpec }
	| { kind: 'renameColumn'; table: string; column: string; to: string }
	| { kind: 'dropColumn'; table: string; column: string };

export const emptyColumn = (): ColumnSpec => ({ name: '', type: 'TEXT', primaryKey: false, notNull: false, unique: false, defaultValue: '' });

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;

function identifier(name: unknown, what: string) {
	const text = String(name ?? '').trim();
	if (!text) throw new Error(`${what} 이름을 적으세요.`);
	if (text.length > 64 || text.includes('\0')) throw new Error(`${what} 이름은 64자까지입니다.`);
	if (/^sqlite_/i.test(text)) throw new Error('sqlite_로 시작하는 이름은 쓸 수 없습니다.');
	return text;
}

/** 입력한 값은 정해진 낱말과 숫자만 그대로 두고, 나머지는 글로 감싼다. 임의의 식은 SQL 실행 탭에서 쓴다. */
function literal(value: string, type: string) {
	if (/^(NULL|TRUE|FALSE|CURRENT_TIMESTAMP|CURRENT_DATE|CURRENT_TIME)$/i.test(value)) return value.toUpperCase();
	if (type !== 'TEXT' && /^-?\d+(\.\d+)?$/.test(value)) return value;
	return `'${value.replaceAll("'", "''")}'`;
}

function definition(column: ColumnSpec, inlineKey: boolean) {
	if (!COLUMN_TYPES.some(([type]) => type === column.type)) throw new Error('지원하지 않는 열 타입입니다.');
	const value = String(column.defaultValue ?? '').trim();
	return [
		quote(identifier(column.name, '열')),
		column.type,
		inlineKey ? 'PRIMARY KEY' : '',
		column.notNull ? 'NOT NULL' : '',
		column.unique && !inlineKey ? 'UNIQUE' : '',
		value ? `DEFAULT ${literal(value, column.type)}` : ''
	]
		.filter(Boolean)
		.join(' ');
}

export function changeSql(change: Change): string {
	const table = quote(identifier(change.table, '테이블'));
	switch (change.kind) {
		case 'create': {
			if (!change.columns.length) throw new Error('열을 하나 이상 넣으세요.');
			const names = change.columns.map((column) => identifier(column.name, '열').toLowerCase());
			if (new Set(names).size !== names.length) throw new Error('같은 이름의 열이 있습니다.');
			const keys = change.columns.filter((column) => column.primaryKey);
			const lines = change.columns.map((column) => definition(column, keys.length === 1 && column.primaryKey));
			if (keys.length > 1) lines.push(`PRIMARY KEY (${keys.map((column) => quote(column.name.trim())).join(', ')})`);
			return `CREATE TABLE ${table} (\n  ${lines.join(',\n  ')}\n)`;
		}
		case 'renameTable':
			return `ALTER TABLE ${table} RENAME TO ${quote(identifier(change.to, '테이블'))}`;
		case 'dropTable':
			return `DROP ${change.view ? 'VIEW' : 'TABLE'} ${table}`;
		case 'addColumn': {
			const { column } = change;
			const value = String(column.defaultValue ?? '').trim();
			// SQLite의 ADD COLUMN이 받지 않는 조합은 실행하기 전에 알려 준다.
			if (column.primaryKey || column.unique) throw new Error('나중에 더하는 열에는 기본 키와 중복 금지를 걸 수 없습니다.');
			if (column.notNull && (!value || /^null$/i.test(value))) throw new Error('필수 열을 더하려면 기본값이 있어야 합니다.');
			return `ALTER TABLE ${table} ADD COLUMN ${definition(column, false)}`;
		}
		case 'renameColumn':
			return `ALTER TABLE ${table} RENAME COLUMN ${quote(identifier(change.column, '열'))} TO ${quote(identifier(change.to, '열'))}`;
		case 'dropColumn':
			return `ALTER TABLE ${table} DROP COLUMN ${quote(identifier(change.column, '열'))}`;
		default:
			throw new Error('지원하지 않는 작업입니다.');
	}
}
