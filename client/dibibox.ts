/**
 * dibiBox HTTP API를 부르는 작은 클라이언트. 다른 라이브러리 없이 이 파일 하나로 동작합니다.
 * API 키를 다루므로 서버 코드에서만 씁니다.
 */

export type Value = string | number | boolean | null;
export type Params = Record<string, Value>;

export interface QueryResult {
	columns: string[];
	/** columns 순서의 배열. 바이너리는 Uint8Array입니다. */
	rows: unknown[][];
	ms: number;
}

export interface ExecResult {
	changes: number;
	/** 2^53을 넘는 값은 문자열로 온다. */
	lastInsertId: number | string;
	/** RETURNING처럼 행을 돌려주는 문장에만 옵니다. */
	columns?: string[];
	rows?: unknown[][];
}

export class DibiBoxError extends Error {
	constructor(
		readonly status: number,
		/** 예: SQL_ERROR, READ_ONLY_KEY, QUERY_TIMEOUT, UNAUTHORIZED */
		readonly code: string,
		message: string
	) {
		super(message);
		this.name = 'DibiBoxError';
	}
}

export interface Options {
	/** 관리 화면의 데이터베이스 상세에 보이는 HTTP 주소. 예: https://db.example.com/api/me/blog */
	url: string;
	/** dbx_ro_ 또는 dbx_rw_ 로 시작하는 API 키 */
	key: string;
	fetch?: (url: string, init: RequestInit) => Promise<Response>;
}

const decodeRows = (rows: unknown[][]) =>
	rows.map((row) =>
		row.map((value) => {
			const base64 = (value as { $base64?: unknown } | null)?.$base64;
			return typeof base64 === 'string' ? Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)) : value;
		})
	);

function check(params: Params) {
	for (const [name, value] of Object.entries(params)) {
		if (value !== null && !['string', 'number', 'boolean'].includes(typeof value))
			throw new TypeError(`params.${name}: 문자열, 숫자, 참/거짓, null만 보낼 수 있습니다.`);
	}
	return params;
}

/** ORM이 만든 ? 자리를 이름 파라미터($p0, $p1…)로 바꿉니다. 문자열과 주석 안의 ?는 그대로 둡니다. */
export function toNamed(sql: string, values: unknown[]) {
	let index = 0;
	const named = sql.replace(
		/('(?:[^']|'')*'|"(?:[^"]|"")*"|`(?:[^`]|``)*`|\[[^\]]*\]|--[^\n]*|\/\*[\s\S]*?\*\/)|\?/g,
		(_, kept) => kept ?? `$p${index++}`
	);
	const params: Params = Object.fromEntries(values.map((value, i) => [`p${i}`, value as Value]));
	return { sql: named, params };
}

export function createClient({ url, key, fetch: send = fetch }: Options) {
	if ('document' in globalThis) throw new Error('dibiBox 클라이언트는 서버에서만 씁니다. 브라우저에 넣으면 API 키가 드러납니다.');
	if (!url || !key) throw new Error('url과 key가 필요합니다.');
	const base = url.replace(/\/+$/, '');

	async function call<T>(path: string, body?: unknown): Promise<T> {
		const response = await send(`${base}/${path}`, {
			method: body ? 'POST' : 'GET',
			headers: { authorization: `Bearer ${key}`, ...(body ? { 'content-type': 'application/json' } : {}) },
			body: body ? JSON.stringify(body) : undefined
		});
		const data = (await response.json().catch(() => null)) as any;
		if (!response.ok || !data)
			throw new DibiBoxError(
				response.status,
				data?.error?.code ?? 'HTTP_ERROR',
				data?.error?.message ?? `dibiBox 요청에 실패했습니다(${response.status}).`
			);
		return data;
	}

	const written = (result: ExecResult) => (result.rows ? { ...result, rows: decodeRows(result.rows) } : result);

	/** 읽기 전용으로 실행합니다. */
	async function query(sql: string, params: Params = {}): Promise<QueryResult> {
		const result = await call<QueryResult>('query', { sql, params: check(params) });
		return { ...result, rows: decodeRows(result.rows) };
	}

	/** 읽은 결과를 열 이름을 가진 객체로 돌려줍니다. 열 이름이 겹치면 AS로 구분하세요. */
	async function all<T = Record<string, unknown>>(sql: string, params?: Params): Promise<T[]> {
		const { columns, rows } = await query(sql, params);
		return rows.map((row) => Object.fromEntries(columns.map((column, i) => [column, row[i]])) as T);
	}

	return {
		query,
		all,
		/** 첫 행. 없으면 undefined. */
		get: async <T = Record<string, unknown>>(sql: string, params?: Params): Promise<T | undefined> =>
			(await all<T>(sql, params))[0],
		/** 쓰기 문장 하나. 읽기 및 쓰기 키가 필요합니다. */
		exec: async (sql: string, params: Params = {}) =>
			written(await call<ExecResult>('exec', { sql, params: check(params) })),
		/** 여러 문장을 한 묶음으로 실행합니다. 하나라도 실패하면 전부 되돌립니다. */
		batch: async (statements: { sql: string; params?: Params }[]) => {
			for (const { params } of statements) if (params) check(params);
			const { results } = await call<{ results: ExecResult[] }>('batch', { statements });
			return results.map(written);
		},
		/**
		 * 마이그레이션 SQL(drizzle-kit, Prisma가 만든 파일 그대로)을 한 번에 적용합니다. 실패하거나 외래 키 참조가
		 * 깨지면 전부 되돌립니다. 적용 직전 상태는 관리 화면에서 되돌릴 수 있습니다. 같은 파일을 두 번 적용하지 마세요.
		 */
		migrate: (sql: string) =>
			call<{ statements: number; changes: Record<'created' | 'altered' | 'dropped', { type: string; name: string }[]> }>(
				'migrate',
				{ sql }
			),
		schema: () => call<{ tables: { name: string; type: string; sql: string }[] }>('schema')
	};
}

export type Client = ReturnType<typeof createClient>;
