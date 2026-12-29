import { error, redirect } from '@sveltejs/kit';
import { attempt } from '#lib/server/auth/form.ts';
import { AppError } from '#lib/server/errors.ts';
import { createKey, deleteBucket, getBucket, getConnection, removeKey, setPublic, setQuotas } from '#lib/server/storage/index.ts';

/** 로컬 버킷의 S3 주소는 dibiBox 주소 그대로다. 리전은 아무 값이나 받는다. */
export const load = async ({ locals, params, url }) => {
	try {
		const bucket = await getBucket(locals.account!.id, params.id);
		const connection =
			bucket.storage === 'local' ? { s3_endpoint: url.origin, region: 'us-east-1' } : getConnection(locals.account!.id)!;
		return { connection, bucket };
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
	visibility: async ({ request, locals, params }) => {
		const open = (await request.formData()).get('public') === 'on';
		return attempt(async () => {
			setPublic(locals.account!.id, params.id, open);
			return { visibility: open };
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
