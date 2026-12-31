import { revealResponse } from '#lib/server/auth/reveal.ts';
import { resolveBucket } from '#lib/server/storage/index.ts';
import { revealSecret } from '#lib/server/storage/local.ts';

export const POST = (event) =>
	revealResponse(event, async (account, keyId) => revealSecret(account.id, await resolveBucket(account.id, event.params.name), keyId));
