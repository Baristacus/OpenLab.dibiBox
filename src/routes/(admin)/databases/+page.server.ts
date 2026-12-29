import { redirect } from '@sveltejs/kit';
import { attempt } from '#lib/server/auth/form.ts';
import { createDatabase, listDatabases } from '#lib/server/db/databases.ts';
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
		const name = String((await request.formData()).get('name') ?? '').trim();
		const result = await attempt(() => createDatabase(locals.account!, name));
		if ('status' in result) return result;
		redirect(303, `/databases/${result.name}`);
	}
};
