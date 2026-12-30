/** Prisma ORM(7)을 dibiBox에 연결하는 드라이버 어댑터. dibibox.ts와 함께 씁니다. */
import {
	ColumnTypeEnum,
	DriverAdapterError,
	type ArgType,
	type ColumnType,
	type SqlDriverAdapter,
	type SqlDriverAdapterFactory,
	type SqlQuery,
	type SqlResultSet,
	type Transaction
} from '@prisma/driver-adapter-utils';
import { DibiBoxError, toNamed, type Client } from './dibibox.ts';

export interface PrismaOptions {
	/**
	 * HTTP 요청 여러 개를 한 트랜잭션으로 묶을 수 없습니다. 그래서 기본은 트랜잭션이 필요하면 오류를 냅니다.
	 * 'ignore'로 두면 문장을 하나씩 바로 실행합니다. 중간에 실패해도 앞의 문장은 되돌아가지 않습니다.
	 */
	transactions?: 'error' | 'ignore';
}

const adapter = { provider: 'sqlite', adapterName: 'dibibox' } as const;

function toValue(value: unknown, type?: ArgType) {
	if (value === null || value === undefined) return null;
	if (type?.scalarType === 'bytes' || value instanceof Uint8Array)
		throw new Error('dibiBox HTTP API로는 바이너리 값을 보낼 수 없습니다.');
	if (value instanceof Date || (type?.scalarType === 'datetime' && typeof value === 'string'))
		return new Date(value).toISOString().replace('Z', '+00:00');
	if (typeof value === 'bigint' || type?.scalarType === 'bigint') {
		const number = Number(value);
		if (!Number.isSafeInteger(number)) throw new Error(`정확히 보낼 수 없는 큰 정수입니다: ${value}`);
		return number;
	}
	if (typeof value === 'boolean') return value ? 1 : 0;
	if (typeof value === 'string' && ['int', 'float', 'decimal'].includes(type?.scalarType ?? '')) return Number(value);
	return value;
}

const DATE = /^\d{4}-\d{2}-\d{2}(T| )\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/;

/** SQLite 결과에는 열 타입이 없어 값으로 짐작합니다(Prisma의 D1 어댑터와 같은 방식). */
function columnType(rows: unknown[][], index: number): ColumnType {
	let type: ColumnType | undefined;
	for (const row of rows) {
		const value = row[index];
		if (value === null) continue;
		if (value instanceof Uint8Array) return ColumnTypeEnum.Bytes;
		if (typeof value === 'string') return DATE.test(value) ? ColumnTypeEnum.DateTime : ColumnTypeEnum.Text;
		type = ColumnTypeEnum.UnknownNumber;
	}
	return type ?? ColumnTypeEnum.Int32;
}

/** SQLite의 오류 문구를 Prisma 오류 코드(P2002 등)로 이어지게 바꿉니다. */
function fail(error: unknown): never {
	if (!(error instanceof DibiBoxError) || error.code !== 'SQL_ERROR') throw error;
	const { message } = error;
	const [, detail = ''] = message.split(': ');
	const fields = detail.split(', ').map((field) => field.split('.').pop()!);
	const original = { originalMessage: message };
	if (/^(UNIQUE|PRIMARY KEY) constraint failed/.test(message))
		throw new DriverAdapterError({ ...original, kind: 'UniqueConstraintViolation', constraint: { fields } });
	if (message.startsWith('NOT NULL constraint failed'))
		throw new DriverAdapterError({ ...original, kind: 'NullConstraintViolation', constraint: { fields } });
	if (message.startsWith('FOREIGN KEY constraint failed'))
		throw new DriverAdapterError({ ...original, kind: 'ForeignKeyConstraintViolation', constraint: { foreignKey: {} } });
	if (message.startsWith('no such table'))
		throw new DriverAdapterError({ ...original, kind: 'TableDoesNotExist', table: detail });
	if (message.startsWith('no such column'))
		throw new DriverAdapterError({ ...original, kind: 'ColumnNotFound', column: detail });
	throw new DriverAdapterError({ ...original, kind: 'sqlite', extendedCode: 1, message });
}

function queryable(client: Client) {
	const statement = ({ sql, args, argTypes }: SqlQuery) =>
		toNamed(sql, args.map((value, i) => toValue(value, argTypes[i])));

	return {
		...adapter,
		async queryRaw(query: SqlQuery): Promise<SqlResultSet> {
			const { sql, params } = statement(query);
			const write = async () => client.exec(sql, params);
			let result: { columns?: string[]; rows?: unknown[][]; lastInsertId?: number | string };
			try {
				if (!/^\s*(SELECT|WITH|VALUES|PRAGMA)\b/i.test(sql)) result = await write();
				else {
					try {
						result = await client.query(sql, params);
					} catch (error) {
						if (!(error instanceof DibiBoxError) || error.code !== 'WRITE_NOT_ALLOWED') throw error;
						result = await write();
					}
				}
			} catch (error) {
				fail(error);
			}
			const { columns = [], rows = [], lastInsertId } = result;
			return {
				columnNames: columns,
				columnTypes: columns.map((_, i) => columnType(rows, i)),
				rows,
				...(lastInsertId ? { lastInsertId: String(lastInsertId) } : {})
			};
		},
		async executeRaw(query: SqlQuery): Promise<number> {
			const { sql, params } = statement(query);
			return client.exec(sql, params).then((result) => result.changes, fail);
		}
	};
}

export class PrismaDibiBox implements SqlDriverAdapterFactory {
	readonly provider = adapter.provider;
	readonly adapterName = adapter.adapterName;

	constructor(
		private client: Client,
		private options: PrismaOptions = {}
	) {}

	async connect(): Promise<SqlDriverAdapter> {
		const base = queryable(this.client);
		const { transactions = 'error' } = this.options;
		return {
			...base,
			getConnectionInfo: () => ({ supportsRelationJoins: false, maxBindValues: 999 }),
			async startTransaction(): Promise<Transaction> {
				if (transactions !== 'ignore')
					throw new Error(
						"dibiBox는 여러 요청에 걸친 트랜잭션을 지원하지 않습니다. 원자성 없이 실행하려면 new PrismaDibiBox(client, { transactions: 'ignore' })를 쓰세요."
					);
				return { ...base, options: { usePhantomQuery: true }, commit: async () => {}, rollback: async () => {} };
			},
			async executeScript() {
				throw new Error('dibiBox 어댑터는 마이그레이션 스크립트를 실행하지 않습니다. client.batch를 쓰세요.');
			},
			async dispose() {}
		};
	}
}
