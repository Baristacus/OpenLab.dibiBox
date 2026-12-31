import { Elysia } from 'elysia';
import { openapi } from '@elysiajs/openapi';
import { AppError } from '../errors.ts';
import { authenticate } from '../keys/index.ts';
import { authenticateToken, isAccessToken } from '../oauth/index.ts';
import { challenge } from '../oauth/http.ts';
import { batch, exec, migrate, parseStatement, query, schema } from '../db/engine.ts';
import { handleMcp } from '../mcp/index.ts';
import { databaseSpec, SCALAR_OPTIONS } from './spec.ts';

const errorBody = (status: number, code: string, message: string) =>
	Response.json({ error: { code, message } }, { status });

export function toErrorResponse(error: unknown) {
	if (error instanceof AppError) return errorBody(error.status, error.code, error.message);
	console.error(error);
	return errorBody(500, 'INTERNAL_ERROR', '서버에서 오류가 났습니다.');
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
	const token = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
	try {
		const result =
			token && isAccessToken(token)
				? authenticateToken(token, params.account, params.database)
				: auth(request, params);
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
const statementProperties = {
	sql: { type: 'string', example: 'SELECT * FROM todos WHERE id = $id' },
	params: { type: 'object', example: { id: 1 } }
};

export const app = new Elysia({ prefix: '/api' })
	.onError(({ error, code }) => {
		if (code === 'NOT_FOUND') return errorBody(404, 'NOT_FOUND', '없는 주소입니다.');
		if (code === 'PARSE') return errorBody(400, 'INVALID_JSON', '요청 본문이 올바른 JSON이 아닙니다.');
		return toErrorResponse(error);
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
		({ request, params, body }) => query(auth(request, params).record, parseStatement(body)),
		{ detail: { ...docs('읽기 문장 실행').detail, requestBody: jsonBody(statementProperties, ['sql']) } }
	)
	.post(
		'/:account/:database/exec',
		({ request, params, body }) => exec(authWrite(request, params).record, parseStatement(body)),
		{ detail: { ...docs('쓰기 문장 실행').detail, requestBody: jsonBody(statementProperties, ['sql']) } }
	)
	.post(
		'/:account/:database/batch',
		({ request, params, body }) => {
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
	.get('/:account/:database/schema', ({ request, params }) => schema(auth(request, params).record), docs('데이터베이스 구조'))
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
