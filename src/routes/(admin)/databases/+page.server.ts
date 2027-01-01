import { redirect } from '@sveltejs/kit';
import { AppError } from '#lib/server/errors.ts';
import { attempt } from '#lib/server/auth/form.ts';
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
	create: async ({ request, locals }) => {
		const form = await request.formData();
		const name = String(form.get('name') ?? '').trim();
		if (form.get('kind') === 'vault') {
			const login = String(form.get('login') ?? '').trim();
			const password = String(form.get('password') ?? '');
			// 복구 키는 지금 한 번만 보여 줄 수 있어 바로 옮겨 가지 않는다.
			return attempt(async () => {
				if (password !== String(form.get('confirm') ?? ''))
					throw new AppError(400, 'PASSWORD_MISMATCH', '비밀번호가 서로 다릅니다.');
				const { recoveryKey } = await createVaultDatabase(locals.account!, name, [], login, password);
				return { name, recoveryKey };
			});
		}
		const result = await attempt(() => createDatabase(locals.account!, name));
		if ('status' in result) return result;
		redirect(303, `/databases/${result.name}`);
	}
};
