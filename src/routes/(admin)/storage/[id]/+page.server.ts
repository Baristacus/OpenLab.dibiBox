import { error, redirect } from '@sveltejs/kit';
import { attempt } from '#lib/server/auth/form.ts';
import { AppError } from '#lib/server/errors.ts';
import { createKey, deleteBucket, getBucket, getConnection, removeKey, setQuotas } from '#lib/server/storage/index.ts';

export const load = async ({ locals, params }) => {
	const connection = getConnection(locals.account!.id);
	if (!connection) redirect(303, '/storage');
	try {
		return { connection, bucket: await getBucket(locals.account!.id, params.id) };
	} catch (cause) {
		if (cause instanceof AppError) error(cause.status, cause.message);
		throw cause;
	}
};

const optional = (value: FormDataEntryValue | null, unit: number) => {
	const text = String(value ?? '').trim();
	return text ? Math.round(Number(text) * unit) : null;
};

export const actions = {
	issue: async ({ request, locals, params }) => {
		const form = await request.formData();
		return attempt(async () => ({
			key: await createKey(locals.account!.id, params.id, String(form.get('name') ?? ''), form.get('permission') === 'rw')
		}));
	},
	revoke: async ({ request, locals, params }) => {
		const keyId = String((await request.formData()).get('id'));
		return attempt(async () => removeKey(locals.account!.id, params.id, keyId));
	},
	quotas: async ({ request, locals, params }) => {
		const form = await request.formData();
		return attempt(async () => {
			await setQuotas(locals.account!.id, params.id, {
				maxSize: optional(form.get('maxSize'), 1024 ** 3),
				maxObjects: optional(form.get('maxObjects'), 1)
			});
			return { saved: true };
		});
	},
	delete: async ({ request, locals, params }) => {
		const confirm = String((await request.formData()).get('confirm') ?? '');
		const result = await attempt(async () => {
			await deleteBucket(locals.account!.id, params.id, confirm);
			return {};
		});
		if ('status' in result) return result;
		redirect(303, '/storage');
	}
};
