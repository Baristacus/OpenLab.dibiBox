import { fail } from '@sveltejs/kit';
import { AppError } from '../errors.ts';

/** 폼 액션에서 난 AppError를 화면에 보여 줄 메시지로 바꾼다. */
export async function attempt<T>(run: () => T | Promise<T>) {
	try {
		return await run();
	} catch (error) {
		if (error instanceof AppError) return fail(error.status, { message: error.message });
		throw error;
	}
}
