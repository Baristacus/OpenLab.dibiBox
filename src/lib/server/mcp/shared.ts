/* 일반 DB와 암호 DB의 MCP가 함께 쓰는 것. */
import { z } from 'zod';
import { AppError } from '../errors.ts';

/** writeHint: 읽기 도구에 쓰기 문장이 왔을 때의 안내. 공통 문구의 HTTP 주소는 MCP에서 쓸 수 없다. */
export async function reply(run: () => unknown, writeHint?: string) {
	try {
		return { content: [{ type: 'text' as const, text: JSON.stringify(await run()) }] };
	} catch (error) {
		const code = error instanceof AppError ? error.code : 'INTERNAL_ERROR';
		let message = error instanceof AppError ? error.message : '서버에서 오류가 났습니다.';
		if (code === 'WRITE_NOT_ALLOWED' && writeHint) message = `여기서는 읽기 문장만 실행합니다. ${writeHint}`;
		return { content: [{ type: 'text' as const, text: JSON.stringify({ error: { code, message } }) }], isError: true };
	}
}

export const statementInput = {
	sql: z.string().describe('SQL 문장 하나. 값은 $name 형태의 파라미터로 넣는다.'),
	params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).optional()
};
