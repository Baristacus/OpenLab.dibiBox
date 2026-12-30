import { AppError } from '../errors.ts';

/**
 * SQL 문장 검사. 허용한 종류의 문장 하나만 통과시킨다.
 * PRAGMA는 prepare 단계에서 이미 적용되므로 반드시 prepare 전에 호출한다.
 */
export type Mode = 'read' | 'write';

interface Token {
	kind: 'word' | 'quoted' | 'other';
	text: string;
}

const TOKEN =
	/(\s+|--[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|('(?:[^']|'')*')|("(?:[^"]|"")*"|`(?:[^`]|``)*`|\[[^\]]*\])|([$@:#?][\w$\u0080-\uFFFF]*)|([A-Za-z_\u0080-\uFFFF][\w$\u0080-\uFFFF]*)|([\s\S])/g;

function tokenize(sql: string): Token[] {
	const tokens: Token[] = [];
	for (const m of sql.matchAll(TOKEN)) {
		if (m[1] !== undefined) continue;
		if (m[2] !== undefined) tokens.push({ kind: 'quoted', text: m[2].slice(1, -1) });
		else if (m[3] !== undefined) tokens.push({ kind: 'quoted', text: m[3].slice(1, -1) });
		else if (m[5] !== undefined) tokens.push({ kind: 'word', text: m[5].toUpperCase() });
		else {
			// $name(...)과 $a::b 형태는 SQLite가 괄호 안까지 한 토큰으로 읽어 이 검사와 어긋난다.
			// 한글 같은 글자도 이름이 되며, 문자열과 주석 안의 것은 여기까지 오지 않는다.
			if (m[4] !== undefined && m[4][0] !== '?') {
				const next = m.index + m[4].length;
				if ((m[4].length > 1 && sql[next] === '(') || sql.startsWith('::', next))
					throw blocked('파라미터는 $name, :name, @name 형태만 씁니다.');
			}
			tokens.push({ kind: 'other', text: m[0] });
		}
	}
	return tokens;
}

const READ = new Set(['SELECT', 'WITH', 'VALUES', 'PRAGMA']);
const WRITE = new Set([...READ, 'INSERT', 'UPDATE', 'DELETE', 'REPLACE', 'CREATE', 'DROP', 'ALTER', 'REINDEX', 'ANALYZE', 'VACUUM']);
const INTROSPECTION = new Set([
	'TABLE_INFO', 'TABLE_XINFO', 'TABLE_LIST', 'INDEX_LIST', 'INDEX_INFO', 'INDEX_XINFO', 'FOREIGN_KEY_LIST'
]);
const PLAIN_READ_PRAGMA = new Set(['USER_VERSION', 'APPLICATION_ID', 'PAGE_COUNT', 'PAGE_SIZE', 'ENCODING']);

const blocked = (message: string) => new AppError(400, 'STATEMENT_NOT_ALLOWED', message);
export const writeNotAllowed = () =>
	new AppError(400, 'WRITE_NOT_ALLOWED', '여기서는 읽기 문장만 실행합니다. 쓰기는 /exec 또는 /batch를 쓰세요.');

export function checkSql(sql: string, mode: Mode): void {
	if (sql.includes('\0')) throw blocked('SQL에 NUL 문자를 넣을 수 없습니다.');
	let tokens = tokenize(sql);
	while (tokens.at(-1)?.text === ';') tokens = tokens.slice(0, -1);
	if (!tokens.length) throw blocked('실행할 SQL이 없습니다.');

	const is = (i: number, text: string) => tokens[i]?.kind !== 'quoted' && tokens[i]?.text === text;
	let start = 0;
	if (is(0, 'EXPLAIN')) start = is(1, 'QUERY') && is(2, 'PLAN') ? 3 : 1;
	const verb = tokens[start]?.kind === 'word' ? tokens[start].text : '';

	const trigger = verb === 'CREATE' && (is(start + 1, 'TRIGGER') || is(start + 2, 'TRIGGER'));
	const semicolon = tokens.some((t) => t.kind === 'other' && t.text === ';');
	const smuggled = tokens.some((t) => t.kind === 'word' && ['ATTACH', 'DETACH', 'VACUUM', 'PRAGMA'].includes(t.text));
	if (semicolon && !(trigger && is(tokens.length - 1, 'END') && !smuggled))
		throw blocked('한 번에 한 문장만 실행할 수 있습니다.');

	if (verb === 'ATTACH' || verb === 'DETACH') throw blocked('ATTACH와 DETACH는 쓸 수 없습니다.');
	if (verb === 'VACUUM' && tokens.some((t) => t.kind === 'word' && t.text === 'INTO'))
		throw blocked('VACUUM INTO는 쓸 수 없습니다.');
	if (tokens.some((t) => t.kind !== 'other' && t.text.toUpperCase() === 'LOAD_EXTENSION'))
		throw blocked('확장 불러오기는 쓸 수 없습니다.');

	if (!(mode === 'read' ? READ : WRITE).has(verb)) {
		if (mode === 'read' && WRITE.has(verb)) throw writeNotAllowed();
		throw blocked(`'${verb || tokens[0].text}' 문장은 실행할 수 없습니다.`);
	}

	if (verb === 'PRAGMA') checkPragma(tokens.slice(start + 1), mode);
	if (verb === 'WITH' && mode === 'read' && writesAfterWith(tokens)) throw writeNotAllowed();
}

function checkPragma(tokens: Token[], mode: Mode) {
	// PRAGMA [schema.]name [= value | (argument)]
	const rest = tokens[1]?.text === '.' ? tokens.slice(2) : tokens;
	const name = rest[0]?.text.toUpperCase() ?? '';
	if (INTROSPECTION.has(name)) return;
	if (PLAIN_READ_PRAGMA.has(name) && rest.length === 1) return;
	if (mode === 'write' && name === 'USER_VERSION') return;
	throw blocked(`PRAGMA ${name.toLowerCase()}은(는) 쓸 수 없습니다. 구조를 확인하는 PRAGMA만 됩니다.`);
}

function writesAfterWith(tokens: Token[]) {
	let depth = 0;
	return tokens.some((t, i) => {
		if (t.kind === 'quoted') return false;
		if (t.text === '(') depth++;
		else if (t.text === ')') depth--;
		else if (depth === 0 && ['INSERT', 'UPDATE', 'DELETE'].includes(t.text)) return true;
		else if (depth === 0 && t.text === 'REPLACE' && tokens[i + 1]?.text !== '(') return true;
		return false;
	});
}
