import { redirect } from '@sveltejs/kit';
import { endSession } from '#lib/server/auth/index.ts';

export const load = () => redirect(303, '/databases');

export const actions = {
	default: ({ cookies }) => {
		endSession(cookies);
		redirect(303, '/login');
	}
};
