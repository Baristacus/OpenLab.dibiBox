import { AppError } from '#lib/server/errors.ts';
import { getDatabase } from '#lib/server/db/databases.ts';
import { revealMasterKey } from '#lib/server/vault/admin.ts';

// MCP용 키는 관리자 비밀번호가 아니라 마스터 아이디와 비밀번호를 볼 때마다 확인한다.
export const POST = async ({ request, locals, params }) => {
	const headers = { 'cache-control': 'no-store' };
	try {
		const record = getDatabase(locals.account!.id, params.name);
		if (record.kind !== 'vault') throw new AppError(400, 'INVALID_REQUEST', '암호 DB에서만 쓸 수 있습니다.');
		const { id, login, password } = await request.json().catch(() => ({}));
		if (!login || !password) throw new AppError(401, 'PASSWORD_REQUIRED', '마스터 아이디와 비밀번호를 입력하세요.');
		return Response.json({ secret: await revealMasterKey(record, String(login), String(password), String(id ?? '')) }, { headers });
	} catch (error) {
		if (!(error instanceof AppError)) throw error;
		return Response.json({ code: error.code, message: error.message }, { status: error.status, headers });
	}
};
