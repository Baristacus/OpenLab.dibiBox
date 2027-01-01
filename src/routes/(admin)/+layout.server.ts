import { listDatabases } from '#lib/server/db/databases.ts';
import { bucketNames, getConnection } from '#lib/server/storage/index.ts';

export const load = async ({ locals }) => {
	// 사이드바의 데이터베이스 하위 메뉴. 새로 만든 것이 아래에 쌓인다.
	const databases = locals.account
		? listDatabases(locals.account.id).sort((a, b) => a.created_at - b.created_at || a.id.localeCompare(b.id))
		: [];
	return {
		account: locals.account,
		databaseNames: databases.map((database) => database.name),
		vaultNames: databases.filter((database) => database.kind === 'vault').map((database) => database.name),
		buckets: locals.account ? await bucketNames(locals.account.id) : [],
		garage: locals.account ? !!getConnection(locals.account.id) : false
	};
};
