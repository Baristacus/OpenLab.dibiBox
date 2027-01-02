/*
 * 암호 DB의 HTTP API. 서비스의 서버는 DB 키와 로그인한 사용자의 접속 열쇠를 함께 보내고,
 * MCP용 키(dbxk_)는 MCP 연결에서만 받는다. 요청 내용은 로그에 남기지 않는다.
 */
import { AppError } from '../errors.ts';
import { checkSql } from '../guard/index.ts';
import { filePath, findDatabase, touchDatabase, type DbRecord } from '../db/databases.ts';
import { parseStatement, type Statement, beforeMigratePath } from '../db/engine.ts';
import { authenticate, type Permission } from '../keys/index.ts';
import { limited, loginKey } from '../vault/limit.ts';
import type { Auth } from '../vault/vault.ts';
import { vaultRunner } from '../vault/runner.ts';

export type Address = { account: string; database: string };
export const USER_HEADER = 'x-dibibox-user';

const denied = () => new AppError(401, 'UNAUTHORIZED', '키가 없거나 이 데이터베이스에서 쓸 수 없는 키입니다.');
const bad = (message: string) => new AppError(400, 'INVALID_REQUEST', message);

const bearer = (request: Request) => /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
export const isUserKey = (request: Request) => bearer(request)?.startsWith('dbxk_') ?? false;

/** DB 키를 확인하고 암호 DB인지 본다. write면 읽기 전용 DB 키를 거절한다. */
function open(request: Request, params: Address, write = false) {
	const result = authenticate(request.headers.get('authorization'), params.account, params.database);
	if (result.record.kind !== 'vault') throw new AppError(400, 'NOT_VAULT_DATABASE', '암호 DB에서만 쓰는 주소입니다.');
	if (write && result.permission !== 'rw') throw new AppError(403, 'READ_ONLY_KEY', '읽기 키로는 쓸 수 없습니다.');
	return result;
}

function userToken(request: Request) {
	const token = request.headers.get(USER_HEADER);
	if (!token) throw new AppError(401, 'LOGIN_REQUIRED', `로그인한 사용자의 접속 열쇠를 ${USER_HEADER} 헤더로 보내세요.`);
	return token;
}

/** 본문에서 문자열 항목을 꺼낸다. */
function fields<K extends string>(body: unknown, ...names: K[]) {
	const input = (body ?? {}) as Record<string, unknown>;
	for (const name of names)
		if (typeof input[name] !== 'string' || (input[name] as string).length > 1000) throw bad(`${name}(문자열)이 필요합니다.`);
	return input as Record<K, string> & Record<string, unknown>;
}

const tokenKey = (record: DbRecord, token: string) => `${record.id}:confirm:${token.split('.')[0]}`;

// ── 가입과 로그인 ──

export async function signup(request: Request, params: Address, body: unknown) {
	const { record } = open(request, params, true);
	const { login, password } = fields(body, 'login', 'password');
	const result = await vaultRunner.call(filePath(record), 'signup', login, password);
	touchDatabase(record);
	return result;
}

export async function login(request: Request, params: Address, body: unknown) {
	const { record } = open(request, params);
	const { login, password } = fields(body, 'login', 'password');
	return limited(loginKey(record, 'login', login), () => vaultRunner.call(filePath(record), 'login', login, password));
}

export async function me(request: Request, params: Address) {
	const { record } = open(request, params);
	return vaultRunner.call(filePath(record), 'me', userToken(request));
}

export async function logout(request: Request, params: Address) {
	const { record } = open(request, params);
	await vaultRunner.call(filePath(record), 'logout', userToken(request));
	return { ok: true };
}

export async function recover(request: Request, params: Address, body: unknown) {
	const { record } = open(request, params, true);
	const { login, recoveryKey, newPassword } = fields(body, 'login', 'recoveryKey', 'newPassword');
	return limited(loginKey(record, 'recover', login), () =>
		vaultRunner.call(filePath(record), 'recover', login, recoveryKey, newPassword)
	);
}

export async function changePassword(request: Request, params: Address, body: unknown) {
	const { record } = open(request, params, true);
	const token = userToken(request);
	const { password, newPassword } = fields(body, 'password', 'newPassword');
	await limited(tokenKey(record, token), () => vaultRunner.call(filePath(record), 'changePassword', token, password, newPassword));
	return { ok: true };
}

export async function changeLogin(request: Request, params: Address, body: unknown) {
	const { record } = open(request, params, true);
	const token = userToken(request);
	const { password, login } = fields(body, 'password', 'login');
	await limited(tokenKey(record, token), () => vaultRunner.call(filePath(record), 'changeLogin', token, password, login));
	return { ok: true };
}

export async function createUserKey(request: Request, params: Address, body: unknown) {
	const { record } = open(request, params, true);
	const token = userToken(request);
	const { password, label = '', write = true, days } = fields(body, 'password');
	if (typeof label !== 'string' || typeof write !== 'boolean' || (days !== undefined && typeof days !== 'number'))
		throw bad('label은 문자열, write는 참/거짓, days는 숫자입니다.');
	return limited(tokenKey(record, token), () =>
		vaultRunner.call(filePath(record), 'createApiKey', token, password, { label, write, days })
	);
}

export async function listUserKeys(request: Request, params: Address) {
	const { record } = open(request, params);
	const keys = await vaultRunner.call(filePath(record), 'listKeys', userToken(request));
	// 다시 보기는 관리 화면의 마스터 키에만 있다.
	return { keys: keys.map(({ revealable: _, ...key }) => key) };
}

export async function revokeUserKey(request: Request, params: Address, id: string) {
	const { record } = open(request, params, true);
	if (!(await vaultRunner.call(filePath(record), 'revokeKey', userToken(request), id)))
		throw new AppError(404, 'KEY_NOT_FOUND', '키를 찾을 수 없습니다.');
	return { ok: true };
}

export async function reissueRecovery(request: Request, params: Address, body: unknown) {
	const { record } = open(request, params, true);
	const token = userToken(request);
	const { password } = fields(body, 'password');
	return limited(tokenKey(record, token), () => vaultRunner.call(filePath(record), 'reissueRecovery', token, password));
}

export async function withdraw(request: Request, params: Address, body: unknown) {
	const { record } = open(request, params, true);
	const token = userToken(request);
	const { password } = fields(body, 'password');
	await limited(tokenKey(record, token), () => vaultRunner.call(filePath(record), 'withdraw', token, password));
	return { ok: true };
}

/** MCP 연결에 쓰는 사용자 키를 확인한다. */
export async function userKeyConnection(request: Request, params: Address) {
	const record = findDatabase(params.account, params.database);
	if (record?.kind !== 'vault') throw denied();
	const apiKey = bearer(request)!;
	const { write } = await vaultRunner.call(filePath(record), 'keyInfo', apiKey);
	return { record, apiKey, write };
}

// ── SQL ──

/** MCP용 키(dbxk_)는 MCP 연결에서만 쓴다. HTTP API는 API 키와 로그인으로만 연다. */
function rejectUserKey(request: Request) {
	if (isUserKey(request) || request.headers.get(USER_HEADER)?.startsWith('dbxk_'))
		throw new AppError(403, 'USER_KEY_MCP_ONLY', 'MCP용 키는 MCP 연결에서만 씁니다.');
}

/** API 키와 접속 열쇠. */
function credentials(request: Request, params: Address, write: boolean): { record: DbRecord; auth: Auth } {
	rejectUserKey(request);
	const { record }: { record: DbRecord; permission: Permission } = open(request, params, write);
	return { record, auth: { token: userToken(request) } };
}

const jsonValue = (value: unknown) =>
	value instanceof Uint8Array ? { $base64: Buffer.from(value).toString('base64') } : value;

const values = (params: Statement['params']) =>
	Object.fromEntries(Object.entries(params).map(([name, value]) => [name, typeof value === 'boolean' ? Number(value) : value]));

const encoded = <T extends { rows: unknown[][] }>(result: T) => ({ ...result, rows: result.rows.map((row) => row.map(jsonValue)) });

export async function run(record: DbRecord, auth: Auth, { sql, params }: Statement) {
	const result = await vaultRunner.call(filePath(record), 'run', auth, sql, values(params));
	touchDatabase(record);
	return encoded(result);
}

export async function runBatch(record: DbRecord, auth: Auth, statements: Statement[]) {
	const results = await vaultRunner.call(
		filePath(record),
		'batch',
		auth,
		statements.map(({ sql, params }) => ({ sql, params: values(params) }))
	);
	touchDatabase(record);
	return { results: results.map(encoded) };
}

export async function query(request: Request, params: Address, body: unknown) {
	const { record, auth } = credentials(request, params, false);
	const statement = parseStatement(body);
	checkSql(statement.sql, 'read');
	const started = performance.now();
	const { columns, rows } = await run(record, auth, statement);
	return { columns, rows, ms: Math.round((performance.now() - started) * 100) / 100 };
}

export async function exec(request: Request, params: Address, body: unknown) {
	const { record, auth } = credentials(request, params, true);
	return run(record, auth, parseStatement(body));
}

export async function batch(request: Request, params: Address, body: unknown) {
	const { record, auth } = credentials(request, params, true);
	const statements = (body as { statements?: unknown } | null)?.statements;
	if (!Array.isArray(statements)) throw bad('statements(배열)가 필요합니다.');
	return runBatch(record, auth, statements.map(parseStatement));
}

export async function structure(request: Request, params: Address) {
	rejectUserKey(request);
	const { record } = open(request, params);
	const { tables, history } = await vaultRunner.call(filePath(record), 'structure');
	return { tables, history };
}

/** 읽기 및 쓰기 API 키로 테이블과 열을 더한다. 로그인은 필요 없다. 데이터는 읽지 않는다. */
export async function applyStructure(request: Request, params: Address, body: unknown) {
	rejectUserKey(request);
	const { record } = open(request, params, true);
	const { tables, dryRun = false } = (body ?? {}) as { tables?: unknown; dryRun?: unknown };
	if (!tables || typeof dryRun !== 'boolean') throw bad('tables(객체)가 필요하고 dryRun은 참/거짓입니다.');
	const result = await vaultRunner.call(filePath(record), 'applyStructure', tables, dryRun, beforeMigratePath(record));
	if (result.applied) touchDatabase(record, true);
	return result;
}

export async function schema(request: Request, params: Address) {
	rejectUserKey(request);
	const { record } = open(request, params);
	return { tables: await vaultRunner.call(filePath(record), 'describe') };
}
