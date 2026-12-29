import type { Account } from '#lib/server/auth/index.ts';

declare global {
	namespace App {
		interface Locals {
			account: Account | null;
		}
	}
}

export {};
