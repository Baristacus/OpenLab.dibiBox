import { revealResponse } from '#lib/server/auth/reveal.ts';
import { getDatabase } from '#lib/server/db/databases.ts';
import { revealKey } from '#lib/server/keys/index.ts';

export const POST = (event) =>
	revealResponse(event, (account, keyId) => revealKey(getDatabase(account.id, event.params.name).id, keyId));
