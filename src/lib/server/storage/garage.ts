import { AppError } from '../errors.ts';

/** Garage 관리 API v2 (v2.6.0 명세) 가운데 dibiBox가 쓰는 부분. */
export interface Permissions {
	read?: boolean;
	write?: boolean;
	owner?: boolean;
}
export interface BucketInfo {
	id: string;
	created: string;
	globalAliases: string[];
	keys: { accessKeyId: string; name: string; permissions: Permissions }[];
	objects: number;
	bytes: number;
	quotas: { maxSize: number | null; maxObjects: number | null };
}
export interface KeyInfo {
	accessKeyId: string;
	name: string;
	secretAccessKey?: string | null;
	buckets: { id: string }[];
}

export function garage(url: string, token: string, timeout = 10_000) {
	async function call<T>(operation: string, { query, body }: { query?: Record<string, string>; body?: unknown } = {}, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
		const search = query ? `?${new URLSearchParams(query)}` : '';
		let response: Response;
		try {
			response = await fetch(`${url}/v2/${operation}${search}`, {
				method,
				headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
				body: body === undefined ? undefined : JSON.stringify(body),
				// 토큰을 다른 주소로 넘기지 않는다.
				redirect: 'error',
				signal: AbortSignal.timeout(timeout)
			});
		} catch {
			throw new AppError(502, 'STORAGE_UNREACHABLE', 'Garage 관리 API에 접속하지 못했습니다. 주소를 확인하세요.');
		}
		const text = await response.text();
		if (response.status === 401 || response.status === 403)
			throw new AppError(502, 'STORAGE_FORBIDDEN', `관리 토큰이 맞지 않거나 ${operation} 권한이 없습니다.`);
		if (!response.ok) {
			let message = text;
			try {
				message = JSON.parse(text).message ?? text;
			} catch {
				// 본문이 JSON이 아니면 그대로 보여 준다.
			}
			throw new AppError(400, 'STORAGE_ERROR', `Garage: ${message.slice(0, 300) || response.status}`);
		}
		try {
			return (text ? JSON.parse(text) : null) as T;
		} catch {
			throw new AppError(502, 'STORAGE_ERROR', 'Garage 관리 API의 응답이 아닙니다. 주소를 확인하세요.');
		}
	}

	return {
		listBuckets: () => call<{ id: string; globalAliases: string[] }[]>('ListBuckets'),
		bucket: (id: string) => call<BucketInfo>('GetBucketInfo', { query: { id } }),
		createBucket: (globalAlias: string) => call<BucketInfo>('CreateBucket', { body: { globalAlias } }),
		setQuotas: (id: string, quotas: BucketInfo['quotas']) => call('UpdateBucket', { query: { id }, body: { quotas } }),
		deleteBucket: (id: string) => call('DeleteBucket', { query: { id } }, 'POST'),
		key: (id: string) => call<KeyInfo>('GetKeyInfo', { query: { id } }),
		createKey: (name: string) => call<KeyInfo>('CreateKey', { body: { name } }),
		deleteKey: (id: string) => call('DeleteKey', { query: { id } }, 'POST'),
		allow: (bucketId: string, accessKeyId: string, permissions: Permissions) =>
			call('AllowBucketKey', { body: { bucketId, accessKeyId, permissions } }),
		deny: (bucketId: string, accessKeyId: string, permissions: Permissions) =>
			call('DenyBucketKey', { body: { bucketId, accessKeyId, permissions } })
	};
}
