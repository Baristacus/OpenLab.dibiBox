import { redirect } from '@sveltejs/kit';
import { AppError } from '#lib/server/errors.ts';
import { attempt } from '#lib/server/auth/form.ts';
import { verifyLogin } from '#lib/server/auth/index.ts';
import { createDatabase, createVaultDatabase, listDatabases } from '#lib/server/db/databases.ts';
import { countTables } from '#lib/server/db/engine.ts';
import { countKeys } from '#lib/server/keys/index.ts';

export const load = async ({ locals }) => ({
	databases: await Promise.all(
		listDatabases(locals.account!.id).map(async (database) => ({
			...database,
			tables: await countTables(database),
			keys: countKeys(database.id)
		}))
	)
});

export const actions = {
	create: async ({ request, locals, getClientAddress }) => {
		const form = await request.formData();
		const name = String(form.get('name') ?? '').trim();
		if (form.get('kind') === 'vault') {
			// 기본은 dibiBox 계정 이름과 비밀번호를 마스터 계정으로 쓴다.
			const custom = form.get('custom') === 'on';
			const login = custom ? String(form.get('login') ?? '').trim() : locals.account!.name;
			const password = String(form.get('password') ?? '');
			// 복구 키는 지금 한 번만 보여 줄 수 있어 바로 옮겨 가지 않는다.
			return attempt(async () => {
				if (!custom)
					await verifyLogin(login, password, getClientAddress()).catch((error) => {
						if (error instanceof AppError && error.code === 'LOGIN_FAILED')
							throw new AppError(401, 'LOGIN_FAILED', 'dibiBox 비밀번호가 맞지 않습니다.');
						throw error;
					});
				else if (password !== String(form.get('confirm') ?? ''))
					throw new AppError(400, 'PASSWORD_MISMATCH', '비밀번호가 서로 다릅니다.');
				const { recoveryKey } = await createVaultDatabase(locals.account!, name, [], login, password).catch((error) => {
					// dibiBox 계정의 이름이나 비밀번호가 마스터 계정의 규칙에 맞지 않으면 따로 정하게 안내한다.
					if (!custom && error instanceof AppError && (error.code === 'INVALID_LOGIN' || error.code === 'WEAK_PASSWORD'))
						throw new AppError(400, error.code, `${error.message} "다른 마스터 계정 사용"을 선택해 따로 정하세요.`);
					throw error;
				});
				return { name, recoveryKey };
			});
		}
		const result = await attempt(() => createDatabase(locals.account!, name));
		if ('status' in result) return result;
		redirect(303, `/databases/${result.name}`);
	}
};
