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
	/** dbx_ro_ 또는 dbx_rw_ 로 시작하는 API 키. */
	key: string;
	/** 암호 DB에서 로그인한 사용자의 접속 열쇠. 보통은 client.as(token)을 씁니다. */
	user?: string;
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

/** 암호 DB의 선언 구조. { 테이블: { columns: { 열: 'TEXT NOT NULL' }, links: { 열: 가리키는 테이블 } } } */
export type Structure = Record<string, { columns?: Record<string, string>; links?: Record<string, string> }>;

export interface StructureResult {
	/** 이번에 실제로 바꿨는지. 바꿀 것이 없거나 dryRun이면 false입니다. */
	applied: boolean;
	/** 만든(만들) 것 */
	changes: Record<string, unknown>[];
	/** 관리 화면에서 지웠거나 이름을 바꿔 만들지 않은 것 */
	skipped: string[];
}

export interface UserKey {
	id: string;
	label: string;
	write: boolean;
	/** 밀리초 시각. 만료가 없으면 null입니다. */
	expiresAt: number | null;
	createdAt: number;
}

export interface Client {
	/** 읽기 전용으로 실행합니다. */
	query(sql: string, params?: Params): Promise<QueryResult>;
	/** 읽은 결과를 열 이름을 가진 객체로 돌려줍니다. 열 이름이 겹치면 AS로 구분하세요. */
	all<T = Record<string, unknown>>(sql: string, params?: Params): Promise<T[]>;
	/** 첫 행. 없으면 undefined. */
	get<T = Record<string, unknown>>(sql: string, params?: Params): Promise<T | undefined>;
	/** 쓰기 문장 하나. 읽기 및 쓰기 키가 필요합니다. */
	exec(sql: string, params?: Params): Promise<ExecResult>;
	/** 여러 문장을 한 묶음으로 실행합니다. 하나라도 실패하면 전부 되돌립니다. 암호 DB에서는 lastInsertId가 없습니다. */
	batch(statements: { sql: string; params?: Params }[]): Promise<ExecResult[]>;
	/**
	 * 마이그레이션 SQL(drizzle-kit, Prisma가 만든 파일 그대로)을 한 번에 적용합니다. 실패하거나 외래 키 참조가
	 * 깨지면 전부 되돌립니다. 적용 직전 상태는 관리 화면에서 되돌릴 수 있습니다. 같은 파일을 두 번 적용하지 마세요.
	 * 암호 DB에서는 쓸 수 없습니다.
	 */
	migrate(sql: string): Promise<{ statements: number; changes: Record<'created' | 'altered' | 'dropped', { type: string; name: string }[]> }>;
	/**
	 * 암호 DB: 선언한 구조에서 없는 테이블과 열만 만듭니다. 삭제와 이름 변경은 하지 않습니다.
	 * 관리 화면에서 "API로 구조 추가 허용"을 켜고 읽기 및 쓰기 키로 부릅니다. 같은 구조를 다시 보내도 됩니다.
	 */
	applyStructure(tables: Structure, options?: { dryRun?: boolean }): Promise<StructureResult>;
	/** 암호 DB: 지금 구조와 API로 적용한 기록. */
	structure(): Promise<{ tables: Structure; history: { at: number; changes: Record<string, unknown>[] }[] }>;
	/** 암호 DB에서는 { name, columns } 목록입니다. */
	schema(): Promise<{ tables: { name: string; type: string; sql: string }[] }>;
	/** 암호 DB: 이 사용자로 실행하는 클라이언트. token은 auth.login이 준 접속 열쇠입니다. */
	as(token: string): Client;
	/** 암호 DB의 가입과 로그인. signup, login, recover를 뺀 나머지는 as(token)에서 부릅니다. */
	auth: {
		/** 접속 열쇠가 아직 쓸 수 있는지 확인합니다. 만료됐으면 code가 SESSION_EXPIRED인 오류입니다. */
		me(): Promise<{ userId: string; expiresAt: number }>;
		/** 돌려주는 복구 키는 다시 볼 수 없으니 사용자에게 바로 보여 주세요. */
		signup(login: string, password: string): Promise<{ userId: string; recoveryKey: string }>;
		login(login: string, password: string): Promise<{ token: string; expiresAt: number }>;
		/** 새 복구 키를 돌려줍니다. 로그인은 모두 끊기고 MCP용 키는 남습니다. */
		recover(login: string, recoveryKey: string, newPassword: string): Promise<{ recoveryKey: string }>;
		logout(): Promise<void>;
		/** 현재 비밀번호를 확인하고 바꿉니다. 지금 로그인만 남고, 복구 키와 MCP용 키는 그대로입니다. */
		changePassword(password: string, newPassword: string): Promise<void>;
		/** 아이디(이메일)를 바꿉니다. 마스터 계정은 바꿀 수 없습니다. */
		changeLogin(password: string, login: string): Promise<void>;
		/** MCP용 키를 만듭니다. 키는 이때 한 번만 받습니다. */
		createKey(password: string, options?: { label?: string; write?: boolean; days?: number }): Promise<{ id: string; key: string; expiresAt: number | null }>;
		keys(): Promise<UserKey[]>;
		revokeKey(id: string): Promise<void>;
		reissueRecovery(password: string): Promise<{ recoveryKey: string }>;
		/** 이 사용자와 그 데이터를 모두 지웁니다. 되돌릴 수 없습니다. */
		withdraw(password: string): Promise<void>;
	};
}

export function createClient({ url, key, user, fetch: send = fetch }: Options): Client {
	if ('document' in globalThis) throw new Error('dibiBox 클라이언트는 서버에서만 씁니다. 브라우저에 넣으면 API 키가 드러납니다.');
	if (!url || !key) throw new Error('url과 key가 필요합니다.');
	const base = url.replace(/\/+$/, '');

	async function call<T>(path: string, body?: unknown, method = body ? 'POST' : 'GET'): Promise<T> {
		const response = await send(`${base}/${path}`, {
			method,
			headers: {
				authorization: `Bearer ${key}`,
				...(user ? { 'x-dibibox-user': user } : {}),
				// 본문이 없어도 붙인다. 없으면 출처 검사에 걸려 거절하는 서버 버전이 있다.
				...(method !== 'GET' ? { 'content-type': 'application/json' } : {})
			},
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

	async function query(sql: string, params: Params = {}): Promise<QueryResult> {
		const result = await call<QueryResult>('query', { sql, params: check(params) });
		return { ...result, rows: decodeRows(result.rows) };
	}

	async function all<T = Record<string, unknown>>(sql: string, params?: Params): Promise<T[]> {
		const { columns, rows } = await query(sql, params);
		return rows.map((row) => Object.fromEntries(columns.map((column, i) => [column, row[i]])) as T);
	}

	return {
		query,
		all,
		get: async <T = Record<string, unknown>>(sql: string, params?: Params): Promise<T | undefined> =>
			(await all<T>(sql, params))[0],
		exec: async (sql: string, params: Params = {}) =>
			written(await call<ExecResult>('exec', { sql, params: check(params) })),
		batch: async (statements: { sql: string; params?: Params }[]) => {
			for (const { params } of statements) if (params) check(params);
			const { results } = await call<{ results: ExecResult[] }>('batch', { statements });
			return results.map(written);
		},
		migrate: (sql: string) =>
			call<{ statements: number; changes: Record<'created' | 'altered' | 'dropped', { type: string; name: string }[]> }>(
				'migrate',
				{ sql }
			),
		applyStructure: (tables, { dryRun = false } = {}) => call<StructureResult>('structure', { tables, dryRun }),
		structure: () => call('structure'),
		schema: () => call('schema'),
		as: (token) => createClient({ url, key, user: token, fetch: send }),
		auth: {
			signup: (login, password) => call('auth/signup', { login, password }),
			login: (login, password) => call('auth/login', { login, password }),
			recover: (login, recoveryKey, newPassword) => call('auth/recover', { login, recoveryKey, newPassword }),
			me: () => call('auth/me'),
			logout: async () => void (await call('auth/logout', undefined, 'POST')),
			changePassword: async (password, newPassword) => void (await call('auth/password', { password, newPassword })),
			changeLogin: async (password, login) => void (await call('auth/login-id', { password, login })),
			createKey: (password, options = {}) => call('auth/keys', { ...options, password }),
			keys: async () => (await call<{ keys: UserKey[] }>('auth/keys')).keys,
			revokeKey: async (id) => void (await call(`auth/keys/${encodeURIComponent(id)}`, undefined, 'DELETE')),
			reissueRecovery: (password) => call('auth/recovery-key', { password }),
			withdraw: async (password) => void (await call('auth/withdraw', { password }))
		}
	};
}
