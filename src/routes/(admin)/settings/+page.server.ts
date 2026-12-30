import { fail, redirect } from '@sveltejs/kit';
import { attempt } from '#lib/server/auth/form.ts';
import { changePassword, startSession, verifyLogin } from '#lib/server/auth/index.ts';
import { listPasskeys, removePasskey, supportsPasskey } from '#lib/server/auth/passkeys.ts';
import { allowDownload, createBackup, deleteBackup, listBackups, restoreBackup, uploadBackup } from '#lib/server/backup.ts';
import { checkCondition } from '#lib/bench.js';
import { benchHistory, benchStatus, clearBenchmarks, conditionHistory, startBenchmark, startCondition } from '#lib/server/bench.ts';
import { bodyLimit } from '#lib/server/limit.ts';

export const load = ({ locals, url }) => ({
	supported: supportsPasskey(url),
	passkeys: listPasskeys(locals.account!.id),
	backups: listBackups(),
	maxUpload: bodyLimit(),
	bench: benchStatus(),
	benchHistory: benchHistory(),
	conditionHistory: conditionHistory()
});

/** 백업 탭의 오류는 보안 탭에 보이지 않게 따로 담는다. */
async function backup<T extends object>(run: () => T | Promise<T>) {
	const result = await attempt(run);
	return 'data' in result ? fail(result.status, { backupMessage: result.data.message }) : result;
}

export const actions = {
	password: async ({ request, locals, cookies, url, getClientAddress }) => {
		const data = await request.formData();
		const field = (name: string) => String(data.get(name) ?? '');
		if (field('next') !== field('confirm')) return fail(400, { passwordMessage: '새 비밀번호가 서로 다릅니다.' });
		const result = await attempt(async () => {
			await changePassword(locals.account!, field('current'), field('next'), getClientAddress());
			// 다른 기기는 로그아웃하고, 바꾼 이 브라우저만 이어서 쓴다.
			startSession(cookies, locals.account!.id, url.protocol === 'https:');
			return { changed: true };
		});
		return 'changed' in result ? result : fail(result.status, { passwordMessage: result.data.message });
	},
	removePasskey: async ({ request, locals }) => {
		const id = String((await request.formData()).get('id'));
		const result = await attempt(() => {
			removePasskey(locals.account!.id, id);
			return { removed: true };
		});
		return 'data' in result ? fail(result.status, { removeMessage: result.data.message }) : result;
	},
	bench: async ({ locals }) => {
		// 약 30초가 걸려 요청이 끊길 수 있으므로, 시작만 하고 화면이 진행 상황을 다시 읽는다.
		const result = await attempt(() => {
			void startBenchmark(locals.account!);
			return { started: true };
		});
		return 'data' in result ? fail(result.status, { benchMessage: result.data.message }) : result;
	},
	condition: async ({ request, locals }) => {
		const data = await request.formData();
		const number = (name: string) => Number(data.get(name) || NaN);
		const condition = { users: number('users'), interval: number('interval'), queries: number('queries'), writes: Number(data.get('writes') ?? NaN) };
		const problem = checkCondition(condition);
		if (problem) return fail(400, { benchMessage: problem });
		const result = await attempt(() => {
			void startCondition(locals.account!, condition);
			return { started: true };
		});
		return 'data' in result ? fail(result.status, { benchMessage: result.data.message }) : result;
	},
	resetBench: async () => {
		const result = await attempt(() => {
			clearBenchmarks();
			return { cleared: true };
		});
		return 'data' in result ? fail(result.status, { benchMessage: result.data.message }) : result;
	},
	create: () => backup(async () => ({ created: await createBackup() })),
	upload: async ({ request }) => {
		const file = (await request.formData()).get('file');
		if (!(file instanceof File) || !file.size) return fail(400, { backupMessage: '백업 파일을 고르세요.' });
		return backup(async () => ({ uploaded: await uploadBackup(file) }));
	},
	removeBackup: async ({ request }) => {
		const name = String((await request.formData()).get('name') ?? '');
		return backup(() => {
			deleteBackup(name);
			return { deleted: name };
		});
	},
	download: async ({ request, locals, getClientAddress }) => {
		const data = await request.formData();
		const name = String(data.get('name') ?? '');
		const result = await attempt(async () => {
			await verifyLogin(locals.account!.name, String(data.get('password') ?? ''), getClientAddress());
			return { download: `/settings/backups/${encodeURIComponent(name)}?ticket=${allowDownload(name)}` };
		});
		return 'data' in result ? fail(result.status, { downloadMessage: result.data.message }) : result;
	},
	restore: async ({ request, locals, getClientAddress }) => {
		const data = await request.formData();
		const result = await backup(async () => {
			// 전부를 되돌리는 일이라 비밀번호를 다시 확인한다.
			await verifyLogin(locals.account!.name, String(data.get('password') ?? ''), getClientAddress());
			await restoreBackup(String(data.get('name') ?? ''));
			return { restored: true };
		});
		if (!('restored' in result)) return result;
		redirect(303, '/login?restored');
	}
};
