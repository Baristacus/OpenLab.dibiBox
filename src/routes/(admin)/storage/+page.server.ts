import { redirect } from '@sveltejs/kit';
import { attempt } from '#lib/server/auth/form.ts';
import { diskSpace } from '#lib/server/storage/local.ts';
import { quotaInput } from '#lib/server/storage/quota.ts';
import { connect, createBucket, disconnect, getConnection, listBuckets } from '#lib/server/storage/index.ts';

export const load = async ({ locals }) => ({
	connection: getConnection(locals.account!.id),
	disk: diskSpace(),
	...(await listBuckets(locals.account!.id))
});

export const actions = {
	connect: async ({ request, locals }) => {
		const form = await request.formData();
		const text = (name: string) => String(form.get(name) ?? '');
		return attempt(async () => {
			await connect(locals.account!.id, {
				s3Endpoint: text('s3Endpoint'),
				region: text('region'),
				adminUrl: text('adminUrl'),
				adminToken: text('adminToken')
			});
			return { connected: true };
		});
	},
	disconnect: async ({ locals }) => {
		await disconnect(locals.account!.id);
		return { disconnected: true };
	},
	create: async ({ request, locals }) => {
		const form = await request.formData();
		const name = String(form.get('name') ?? '').trim();
		const target = form.get('target') === 'garage' ? 'garage' : 'local';
		const result = await attempt(async () => ({ id: await createBucket(locals.account!.id, name, target, quotaInput(form.get('maxSize'), 1024 ** 3)) }));
		if ('status' in result) return result;
		redirect(303, `/storage/${name}`);
	}
};
