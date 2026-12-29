import { redirect } from '@sveltejs/kit';
import { attempt } from '#lib/server/auth/form.ts';
import { AppError } from '#lib/server/errors.ts';
import { connect, createBucket, disconnect, getConnection, listBuckets, type Bucket } from '#lib/server/storage/index.ts';

export const load = async ({ locals }) => {
	const connection = getConnection(locals.account!.id);
	let buckets: Bucket[] = [];
	let problem = '';
	if (connection) {
		try {
			buckets = await listBuckets(locals.account!.id);
		} catch (error) {
			if (!(error instanceof AppError)) throw error;
			problem = error.message;
		}
	}
	return { connection, buckets, problem };
};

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
	disconnect: ({ locals }) => {
		disconnect(locals.account!.id);
		return { disconnected: true };
	},
	create: async ({ request, locals }) => {
		const name = String((await request.formData()).get('name') ?? '').trim();
		const result = await attempt(async () => ({ id: await createBucket(locals.account!.id, name) }));
		if ('status' in result) return result;
		redirect(303, `/storage/${result.id}`);
	}
};
