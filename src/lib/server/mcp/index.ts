import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { z } from 'zod';
import { reply, statementInput } from './shared.ts';
import { createVaultServer } from './vault.ts';
import { AppError } from '../errors.ts';
import { batch, exec, migrate, parseStatement, query, schema } from '../db/engine.ts';
import type { DbRecord } from '../db/databases.ts';
import type { Permission } from '../keys/index.ts';
import { guide, instructions } from './guide.ts';

function createServer(record: DbRecord, permission: Permission) {
	const server = new McpServer(
		{ name: `dibibox-${record.name}`, version: '0.2.0' },
		{ instructions: instructions(record.name, permission) }
	);
	const text = guide(record.name, permission);

	// 리소스를 읽지 않는 클라이언트도 있어 도구로도 준다.
	server.registerTool(
		'read_guide',
		{ description: 'dibiBox 사용 안내. 처음 작업하기 전에 읽는다.', annotations: { readOnlyHint: true } },
		() => ({ content: [{ type: 'text' as const, text }] })
	);
	server.registerResource(
		'guide',
		'dibibox://guide',
		{ title: 'dibiBox 사용 안내', mimeType: 'text/markdown' },
		(uri) => ({ contents: [{ uri: uri.href, mimeType: 'text/markdown', text }] })
	);

	server.registerTool(
		'list_tables',
		{ description: '테이블과 뷰 목록', annotations: { readOnlyHint: true } },
		() => reply(async () => (await schema(record)).tables.map(({ name, type }) => ({ name, type })))
	);
	server.registerTool(
		'describe_table',
		{ description: '테이블 하나의 열, 색인, 외래 키, 생성문', inputSchema: { table: z.string() }, annotations: { readOnlyHint: true } },
		({ table }) =>
			reply(async () => {
				const found = (await schema(record)).tables.find((t) => t.name === table);
				if (!found) throw new AppError(404, 'TABLE_NOT_FOUND', `'${table}' 테이블이 없습니다.`);
				return found;
			})
	);
	server.registerTool(
		'query',
		{ description: '읽기 전용 SQL 실행', inputSchema: statementInput, annotations: { readOnlyHint: true } },
		(input) =>
			reply(
				() => query(record, parseStatement(input)),
				permission === 'rw' ? '쓰기는 execute 도구를 쓰세요.' : '읽기 전용 키로 연결해서 쓸 수 없습니다.'
			)
	);
	if (permission === 'rw') {
		server.registerTool(
			'execute',
			{ description: '쓰기 SQL 실행 (INSERT, UPDATE, DELETE, CREATE 등)', inputSchema: statementInput, annotations: { destructiveHint: true } },
			(input) => reply(() => exec(record, parseStatement(input)))
		);
		server.registerTool(
			'batch',
			{
				description:
					'데이터를 바꾸는 여러 문장을 한 묶음으로 실행한다. 하나라도 실패하면 전부 되돌린다. ' +
					'결과의 results에는 문장 순서대로 changes와 lastInsertId가 담긴다. 문장 하나는 execute, 구조 변경은 migrate를 쓴다.',
				inputSchema: { statements: z.array(z.object(statementInput)).min(1).max(500) },
				annotations: { destructiveHint: true }
			},
			({ statements }) => reply(() => batch(record, statements.map(parseStatement)))
		);
		// 되돌리기는 그 뒤에 쌓인 데이터를 지울 수 있어 도구로 주지 않는다.
		server.registerTool(
			'migrate',
			{
				description:
					'여러 문장이 든 SQL로 구조를 한 번에 바꾼다. 하나라도 실패하면 전부 되돌린다. ' +
					'결과의 changes에는 생기고, 정의가 바뀌고, 없어진 테이블·인덱스·뷰·트리거가 담긴다(데이터 변화는 담지 않는다). ' +
					'실행하기 전에 SQL 전문을 사용자에게 보여 주고 확인받는다. 먼저 dryRun: true로 사본에서 시험할 수 있다. ' +
					'직전 상태는 데이터베이스마다 하나만 남아 성공할 때마다 덮어쓰므로, 한 작업의 변경은 한 번에 모아 보낸다. ' +
					'적용 기록이 없으니 같은 SQL을 두 번 보내지 않는다.',
				inputSchema: {
					sql: z.string().describe('세미콜론으로 나눈 SQL 문장들. 파라미터는 쓰지 않는다.'),
					dryRun: z.boolean().optional().describe('true면 사본에서 실행해 결과만 확인하고 데이터베이스는 바꾸지 않는다.')
				},
				annotations: { destructiveHint: true }
			},
			({ sql, dryRun = false }) =>
				reply(async () => ({
					...(await migrate(record, sql, dryRun)),
					applied: !dryRun,
					note: dryRun
						? '사본에서 시험했고 데이터베이스는 바뀌지 않았습니다.'
						: '직전 상태를 하나 남겼습니다. 되돌리기는 사용자가 관리 화면의 "백업과 삭제" 탭에서 합니다. 다음 migrate가 이 사본을 덮어씁니다.'
				}))
		);
	}
	return server;
}

/** 상태를 두지 않는다: 요청마다 키를 확인하고 서버를 새로 만든다. */
export const handleMcp = (request: Request, { record, permission }: { record: DbRecord; permission: Permission }) =>
	serve(request, () => createServer(record, permission));

export const handleVaultMcp = (request: Request, { record, apiKey, write }: { record: DbRecord; apiKey: string; write: boolean }) =>
	serve(request, () => createVaultServer(record, apiKey, write));

async function serve(request: Request, create: () => McpServer) {
	if (request.method !== 'POST') {
		return Response.json(
			{ error: { code: 'METHOD_NOT_ALLOWED', message: 'MCP는 POST로만 요청합니다.' } },
			{ status: 405, headers: { allow: 'POST' } }
		);
	}
	const server = create();
	const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
	await server.connect(transport);
	try {
		return await transport.handleRequest(request);
	} finally {
		await server.close();
	}
}
