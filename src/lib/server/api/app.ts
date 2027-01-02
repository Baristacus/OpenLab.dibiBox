import { Elysia } from 'elysia';
import { openapi } from '@elysiajs/openapi';
import { AppError } from '../errors.ts';
import { VaultError } from '../vault/errors.ts';
import * as vault from './vault.ts';
import { authenticate } from '../keys/index.ts';
import { authenticateToken, isAccessToken } from '../oauth/index.ts';
import { challenge } from '../oauth/http.ts';
import { batch, exec, migrate, parseStatement, query, schema } from '../db/engine.ts';
import { handleMcp, handleVaultMcp } from '../mcp/index.ts';
import { findDatabase } from '../db/databases.ts';
import { databaseSpec, SCALAR_OPTIONS } from './spec.ts';

const errorBody = (status: number, code: string, message: string) =>
	Response.json({ error: { code, message } }, { status });

const VAULT_STATUS: Record<string, number> = {
	AUTH_FAILED: 401,
	SESSION_EXPIRED: 401,
	NOT_YOURS: 403,
	MASTER_ACCOUNT: 403,
	NOT_MASTER: 403,
	READ_ONLY: 403,
	QUERY_TIMEOUT: 408,
	LOGIN_TAKEN: 409,
	STRUCTURE_DISABLED: 403,
	STRUCTURE_CONFLICT: 409,
	INTERNAL_ERROR: 500,
	SERVER_BUSY: 503
};

/** quiet: 예상 못 한 오류도 출력하지 않는다. 암호 DB의 요청은 로그를 남기지 않는다. */
export function toErrorResponse(error: unknown, quiet = false) {
	if (error instanceof VaultError) return errorBody(VAULT_STATUS[error.code] ?? 400, error.code, error.message);
	if (error instanceof AppError) return errorBody(error.status, error.code, error.message);
	if (!quiet) console.error(error);
	return errorBody(500, 'INTERNAL_ERROR', '서버에서 오류가 났습니다.');
}

/** 암호 DB는 SQL을 다른 방식으로 실행한다. 사용자 키는 암호 DB에만 있다. */
function isVault(request: Request, params: vault.Address) {
	return vault.isUserKey(request) || auth(request, params).record.kind === 'vault';
}

function auth(request: Request, params: { account: string; database: string }) {
	return authenticate(request.headers.get('authorization'), params.account, params.database);
}

function authWrite(request: Request, params: { account: string; database: string }) {
	const result = auth(request, params);
	if (result.permission !== 'rw') throw new AppError(403, 'READ_ONLY_KEY', '읽기 키로는 쓸 수 없습니다.');
	return result;
}

/** MCP만 API 키와 OAuth 토큰을 모두 받는다. 401에는 OAuth 로그인을 시작할 곳을 알려 준다. */
function mcp(request: Request, params: { account: string; database: string }) {
	// 암호 DB는 사용자 키로만 연결한다.
	if (vault.isUserKey(request))
		return vault.userKeyConnection(request, params).then((connection) => handleVaultMcp(request, connection));
	const token = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
	try {
		const result =
			token && isAccessToken(token)
				? authenticateToken(token, params.account, params.database)
				: auth(request, params);
		if (result.record.kind === 'vault')
			throw new AppError(400, 'USER_KEY_REQUIRED', '암호 DB의 MCP는 MCP용 키(dbxk_)로 연결합니다. 관리 화면의 "MCP 연결" 탭에서 발급하세요.');
		return handleMcp(request, result);
	} catch (error) {
		if (!(error instanceof AppError) || error.status !== 401) throw error;
		const response = toErrorResponse(error);
		response.headers.set('www-authenticate', challenge(new URL(request.url), params, !!token));
		return response;
	}
}

const docs = (summary: string) => ({ detail: { summary, security: [{ key: [] }] } });
// 문서에만 쓰는 스키마. 플러그인의 OpenAPI 타입과 맞추지 않고 넘긴다.
const jsonBody = (properties: object, required: string[]): any => ({
	content: { 'application/json': { schema: { type: 'object', properties, required } } }
});
const strings = (names: string[]) => jsonBody(Object.fromEntries(names.map((name) => [name, { type: 'string' }])), names);
const authDocs = (summary: string, names: string[]) => ({
	detail: { ...docs(`암호 DB: ${summary}`).detail, requestBody: strings(names) }
});
/** 로그인한 사용자의 접속 열쇠도 필요한 주소. */
const userDocs = (summary: string, names?: string[]) => ({
	detail: {
		...docs(`암호 DB: ${summary}`).detail,
		description: `로그인해 받은 접속 열쇠를 ${vault.USER_HEADER} 헤더로 함께 보냅니다.`,
		...(names && { requestBody: strings(names) })
	}
});
const statementProperties = {
	sql: { type: 'string', example: 'SELECT * FROM todos WHERE id = $id' },
	params: { type: 'object', example: { id: 1 } }
};

export const app = new Elysia({ prefix: '/api' })
	.onError(({ error, code, params }) => {
		if (code === 'NOT_FOUND') return errorBody(404, 'NOT_FOUND', '없는 주소입니다.');
		if (code === 'PARSE') return errorBody(400, 'INVALID_JSON', '요청 본문이 올바른 JSON이 아닙니다.');
		const { account, database } = (params ?? {}) as Partial<vault.Address>;
		return toErrorResponse(error, !!account && !!database && findDatabase(account, database)?.kind === 'vault');
	})
	.use(
		openapi({
			path: '/docs',
			// 문서 화면 스크립트는 CDN 대신 이 서버에서 고정한 버전을 제공한다(package.json의 vendor).
			scalar: {
				cdn: '/vendor/scalar.js',
				...SCALAR_OPTIONS
			} as any,
			documentation: {
				info: { title: 'dibiBox API', version: '0.2.0', description: '키를 Authorization: Bearer 헤더로 보냅니다.' },
				components: { securitySchemes: { key: { type: 'http', scheme: 'bearer' } } }
			}
		})
	)
	.post(
		'/:account/:database/query',
		({ request, params, body }) =>
			isVault(request, params)
				? vault.query(request, params, body)
				: query(auth(request, params).record, parseStatement(body)),
		{ detail: { ...docs('읽기 문장 실행').detail, requestBody: jsonBody(statementProperties, ['sql']) } }
	)
	.post(
		'/:account/:database/exec',
		({ request, params, body }) =>
			isVault(request, params)
				? vault.exec(request, params, body)
				: exec(authWrite(request, params).record, parseStatement(body)),
		{ detail: { ...docs('쓰기 문장 실행').detail, requestBody: jsonBody(statementProperties, ['sql']) } }
	)
	.post(
		'/:account/:database/batch',
		({ request, params, body }) => {
			if (isVault(request, params)) return vault.batch(request, params, body);
			const { record } = authWrite(request, params);
			const statements = (body as { statements?: unknown } | null)?.statements;
			if (!Array.isArray(statements)) throw new AppError(400, 'INVALID_REQUEST', 'statements(배열)가 필요합니다.');
			return batch(record, statements.map(parseStatement));
		},
		{
			detail: {
				...docs('여러 문장을 한 묶음으로 실행').detail,
				requestBody: jsonBody(
					{ statements: { type: 'array', items: { type: 'object', properties: statementProperties } } },
					['statements']
				)
			}
		}
	)
	.post(
		'/:account/:database/migrate',
		({ request, params, body }) => {
			const { record } = authWrite(request, params);
			const sql = (body as { sql?: unknown } | null)?.sql;
			if (typeof sql !== 'string') throw new AppError(400, 'INVALID_REQUEST', 'sql(문자열)이 필요합니다.');
			return migrate(record, sql);
		},
		{
			detail: {
				...docs('마이그레이션 SQL 적용').detail,
				requestBody: jsonBody({ sql: { type: 'string', example: 'ALTER TABLE todos ADD COLUMN done INTEGER;' } }, ['sql'])
			}
		}
	)
	.get(
		'/:account/:database/schema',
		({ request, params }) =>
			isVault(request, params) ? vault.schema(request, params) : schema(auth(request, params).record),
		docs('데이터베이스 구조')
	)
	.get('/:account/:database/structure', ({ request, params }) => vault.structure(request, params), docs('암호 DB: 지금 구조와 적용 기록'))
	.post('/:account/:database/structure', ({ request, params, body }) => vault.applyStructure(request, params, body), {
		detail: {
			...docs('암호 DB: 없는 테이블과 열 더하기').detail,
			requestBody: jsonBody({ tables: { type: 'object' }, dryRun: { type: 'boolean' } }, ['tables'])
		}
	})
	.post('/:account/:database/auth/signup', ({ request, params, body }) => vault.signup(request, params, body), authDocs('가입', ['login', 'password']))
	.post('/:account/:database/auth/login', ({ request, params, body }) => vault.login(request, params, body), authDocs('로그인', ['login', 'password']))
	.get('/:account/:database/auth/me', ({ request, params }) => vault.me(request, params), userDocs('로그인 확인'))
	.post('/:account/:database/auth/logout', ({ request, params }) => vault.logout(request, params), userDocs('로그아웃'))
	.post(
		'/:account/:database/auth/recover',
		({ request, params, body }) => vault.recover(request, params, body),
		authDocs('복구 키로 비밀번호 새로 정하기', ['login', 'recoveryKey', 'newPassword'])
	)
	.post('/:account/:database/auth/password', ({ request, params, body }) => vault.changePassword(request, params, body), userDocs('비밀번호 변경', ['password', 'newPassword']))
	.post('/:account/:database/auth/login-id', ({ request, params, body }) => vault.changeLogin(request, params, body), userDocs('아이디 변경', ['password', 'login']))
	.post('/:account/:database/auth/recovery-key', ({ request, params, body }) => vault.reissueRecovery(request, params, body), userDocs('복구 키 재발급', ['password']))
	.post('/:account/:database/auth/withdraw', ({ request, params, body }) => vault.withdraw(request, params, body), userDocs('탈퇴', ['password']))
	.get('/:account/:database/auth/keys', ({ request, params }) => vault.listUserKeys(request, params), userDocs('MCP용 키 목록'))
	.post('/:account/:database/auth/keys', ({ request, params, body }) => vault.createUserKey(request, params, body), userDocs('MCP용 키 발급', ['password']))
	.delete('/:account/:database/auth/keys/:id', ({ request, params }) => vault.revokeUserKey(request, params, params.id), userDocs('MCP용 키 폐기'))
	.get(
		'/:account/:database/openapi.json',
		async ({ request, params }) => {
			const { tables } = await schema(auth(request, params).record);
			return databaseSpec(new URL(request.url).origin, params.account, params.database, tables);
		},
		docs('이 데이터베이스의 API 문서(OpenAPI)')
	)
	.all(
		'/:account/:database/mcp',
		({ request, params }) => mcp(request, params),
		{ parse: 'none', detail: { hide: true } }
	);
