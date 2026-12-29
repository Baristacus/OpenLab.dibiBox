/** Drizzle ORM(0.45)을 dibiBox에 연결합니다. dibibox.ts와 함께 씁니다. */
import { drizzle, type AsyncBatchRemoteCallback, type AsyncRemoteCallback } from 'drizzle-orm/sqlite-proxy';
import type { DrizzleConfig } from 'drizzle-orm/utils';
import { DibiBoxError, toNamed, type Client } from './dibibox.ts';

export function drizzleDibiBox<TSchema extends Record<string, unknown> = Record<string, never>>(
	client: Client,
	config?: DrizzleConfig<TSchema>
) {
	const shape = (method: string, rows: unknown[][] = []) => ({
		rows: (method === 'get' ? rows[0] : rows) as any[]
	});

	const one: AsyncRemoteCallback = async (text, values, method) => {
		const { sql, params } = toNamed(text, values);
		const write = async () => shape(method, (await client.exec(sql, params)).rows);
		if (method === 'run' || !/^\s*(SELECT|WITH|VALUES|PRAGMA)\b/i.test(sql)) return write();
		try {
			return shape(method, (await client.query(sql, params)).rows);
		} catch (error) {
			// WITH … INSERT처럼 읽기로 시작하는 쓰기 문장
			if (error instanceof DibiBoxError && error.code === 'WRITE_NOT_ALLOWED') return write();
			throw error;
		}
	};

	// db.batch([...])는 /batch로 보내 한 트랜잭션으로 실행합니다. 읽기 및 쓰기 키가 필요합니다.
	const many: AsyncBatchRemoteCallback = async (queries) => {
		const results = await client.batch(queries.map(({ sql, params }) => toNamed(sql, params)));
		return results.map((result, i) => shape(queries[i].method, result.rows));
	};

	return drizzle<TSchema>(one, many, config);
}
