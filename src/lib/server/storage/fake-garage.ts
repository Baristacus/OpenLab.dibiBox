/** 시험용 가짜 Garage 관리 API. v2.6.0 명세의 경로와 모양을 따른다. 앱에서는 쓰지 않는다. */
interface FakeBucket {
	id: string;
	alias: string;
	objects: number;
	bytes: number;
	quotas: { maxSize: number | null; maxObjects: number | null };
}

export function fakeGarage(token: string, port = 0) {
	const buckets = new Map<string, FakeBucket>();
	const keys = new Map<string, { name: string; secret: string }>();
	const grants = new Map<string, { read: boolean; write: boolean; owner: boolean }>();
	const hex = (n: number) => Buffer.from(crypto.getRandomValues(new Uint8Array(n))).toString('hex');
	const error = (status: number, message: string) => Response.json({ code: 'Error', message }, { status });
	const granted = (bucket: string, key: string) => Object.values(grants.get(`${bucket}:${key}`) ?? {}).some(Boolean);

	const info = (bucket: FakeBucket) => ({
		id: bucket.id,
		created: new Date().toISOString(),
		globalAliases: [bucket.alias],
		websiteAccess: false,
		objects: bucket.objects,
		bytes: bucket.bytes,
		quotas: bucket.quotas,
		keys: [...keys]
			.filter(([id]) => granted(bucket.id, id))
			.map(([id, key]) => ({ accessKeyId: id, name: key.name, permissions: grants.get(`${bucket.id}:${id}`), bucketLocalAliases: [] }))
	});

	const server = Bun.serve({
		port,
		hostname: '127.0.0.1',
		async fetch(request) {
			if (request.headers.get('authorization') !== `Bearer ${token}`) return error(403, 'Forbidden');
			const url = new URL(request.url);
			const operation = url.pathname.replace('/v2/', '');
			const id = url.searchParams.get('id') ?? '';
			const body = request.method === 'POST' && request.headers.get('content-type') ? ((await request.json()) as any) : null;
			const bucket = buckets.get(body?.bucketId ?? id);
			switch (operation) {
				case 'ListBuckets':
					return Response.json([...buckets.values()].map((b) => ({ id: b.id, globalAliases: [b.alias], localAliases: [] })));
				case 'GetBucketInfo':
					return bucket ? Response.json(info(bucket)) : error(404, 'Bucket not found');
				case 'CreateBucket': {
					if ([...buckets.values()].some((b) => b.alias === body.globalAlias)) return error(409, 'Alias already exists');
					const created = { id: hex(32), alias: body.globalAlias, objects: 0, bytes: 0, quotas: { maxSize: null, maxObjects: null } };
					buckets.set(created.id, created);
					return Response.json(info(created));
				}
				case 'UpdateBucket':
					if (!bucket) return error(404, 'Bucket not found');
					bucket.quotas = body.quotas;
					return Response.json(info(bucket));
				case 'DeleteBucket':
					if (!bucket) return error(404, 'Bucket not found');
					if (bucket.objects) return error(400, 'Bucket is not empty');
					buckets.delete(id);
					return new Response();
				case 'CreateKey': {
					const keyId = 'GK' + hex(12);
					keys.set(keyId, { name: body.name, secret: hex(32) });
					return Response.json({ accessKeyId: keyId, name: body.name, secretAccessKey: keys.get(keyId)!.secret, buckets: [] });
				}
				case 'GetKeyInfo': {
					const key = keys.get(id);
					if (!key) return error(404, 'Key not found');
					const used = [...buckets.keys()].filter((b) => granted(b, id)).map((b) => ({ id: b }));
					return Response.json({ accessKeyId: id, name: key.name, buckets: used });
				}
				case 'DeleteKey':
					keys.delete(id);
					return new Response();
				case 'AllowBucketKey':
				case 'DenyBucketKey': {
					if (!bucket || !keys.has(body.accessKeyId)) return error(404, 'Not found');
					const at = `${bucket.id}:${body.accessKeyId}`;
					const next = { ...(grants.get(at) ?? { read: false, write: false, owner: false }) };
					for (const [name, on] of Object.entries(body.permissions))
						if (on) next[name as keyof typeof next] = operation === 'AllowBucketKey';
					grants.set(at, next);
					return Response.json(info(bucket));
				}
				default:
					return error(404, 'Unknown operation');
			}
		}
	});

	return { url: `http://127.0.0.1:${server.port}`, buckets, keys, grants, stop: () => server.stop(true) };
}
