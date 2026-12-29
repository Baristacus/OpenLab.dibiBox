import { attempt } from '#lib/server/auth/form.ts';
import { listPasskeys, removePasskey, supportsPasskey } from '#lib/server/auth/passkeys.ts';

export const load = ({ locals, url }) => ({
	supported: supportsPasskey(url),
	passkeys: listPasskeys(locals.account!.id)
});

export const actions = {
	remove: async ({ request, locals }) => {
		const id = String((await request.formData()).get('id'));
		return attempt(() => {
			removePasskey(locals.account!.id, id);
			return { removed: true };
		});
	}
};
