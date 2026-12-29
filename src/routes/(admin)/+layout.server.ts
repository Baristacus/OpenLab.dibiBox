import { listDatabases } from '#lib/server/db/databases.ts';

export const load = ({ locals }) => ({
	account: locals.account,
	// 사이드바의 데이터베이스 하위 메뉴
	databaseNames: locals.account ? listDatabases(locals.account.id).map((database) => database.name) : []
});
