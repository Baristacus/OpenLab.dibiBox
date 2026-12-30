import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { z } from 'zod';
import { AppError } from '../errors.ts';
import { exec, parseStatement, query, schema } from '../db/engine.ts';
import type { DbRecord } from '../db/databases.ts';
import type { Permission } from '../keys/index.ts';
import { guide, instructions } from './guide.ts';

/** writeHint: 읽기 도구에 쓰기 문장이 왔을 때의 안내. 공통 문구의 HTTP 주소는 MCP에서 쓸 수 없다. */
async function reply(run: () => unknown, writeHint?: string) {
	try {
		return { content: [{ type: 'text' as const, text: JSON.stringify(await run()) }] };
	} catch (error) {
		const code = error instanceof AppError ? error.code : 'INTERNAL_ERROR';
		let message = error instanceof AppError ? error.message : '서버에서 오류가 났습니다.';
		if (code === 'WRITE_NOT_ALLOWED' && writeHint) message = `여기서는 읽기 문장만 실행합니다. ${writeHint}`;
		return { content: [{ type: 'text' as const, text: JSON.stringify({ error: { code, message } }) }], isError: true };
	}
}

const statementInput = {
	sql: z.string().describe('SQL 문장 하나. 값은 $name 형태의 파라미터로 넣는다.'),
	params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).optional()
};

function createServer(record: DbRecord, permission: Permission) {
	const server = new McpServer(
		{ name: `dibibox-${record.name}`, version: '0.1.0' },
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
	}
	return server;
}

/** 상태를 두지 않는다: 요청마다 키를 확인하고 서버를 새로 만든다. */
export async function handleMcp(request: Request, { record, permission }: { record: DbRecord; permission: Permission }) {
	if (request.method !== 'POST') {
		return Response.json(
			{ error: { code: 'METHOD_NOT_ALLOWED', message: 'MCP는 POST로만 요청합니다.' } },
			{ status: 405, headers: { allow: 'POST' } }
		);
	}
	const server = createServer(record, permission);
	const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
	await server.connect(transport);
	try {
		return await transport.handleRequest(request);
	} finally {
		await server.close();
	}
}
