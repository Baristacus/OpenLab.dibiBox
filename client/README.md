# dibiBox 클라이언트

다른 백엔드에서 dibiBox를 쓰기 위한 TypeScript 파일입니다. npm 패키지가 아니므로 필요한 파일을 내 프로젝트에 복사해 씁니다(예: `src/lib/server/`).

| 파일         | 용도                  | 필요한 패키지                 |
| ------------ | --------------------- | ----------------------------- |
| `dibibox.ts` | 기본 클라이언트(필수) | 없음                          |
| `drizzle.ts` | Drizzle ORM 0.45      | `drizzle-orm`                 |
| `prisma.ts`  | Prisma ORM 7          | `@prisma/driver-adapter-utils` |

**API 키는 서버 코드에서만 씁니다.** 브라우저에 넣으면 누구나 데이터베이스를 읽고 바꿀 수 있어, 브라우저에서는 클라이언트가 만들어지지 않습니다.

## 기본 클라이언트

```ts
import { createClient } from './dibibox.ts';

const db = createClient({ url: process.env.DIBIBOX_URL!, key: process.env.DIBIBOX_KEY! });
// url은 데이터베이스 상세의 HTTP 주소입니다. 예: https://db.example.com/api/me/blog

const posts = await db.all<{ id: number; title: string }>('SELECT id, title FROM posts WHERE draft = $draft', { draft: false });
const post = await db.get('SELECT * FROM posts WHERE id = $id', { id: 1 });
await db.exec('INSERT INTO posts (title) VALUES ($title)', { title: '첫 글' });
await db.batch([{ sql: 'DELETE FROM tags' }, { sql: 'DELETE FROM posts' }]); // 하나라도 실패하면 전부 되돌립니다.
```

실패하면 `DibiBoxError`를 던집니다. `status`와 `code`(`SQL_ERROR`, `READ_ONLY_KEY`, `QUERY_TIMEOUT` 등)로 구분합니다.

## Drizzle

```ts
import { createClient } from './dibibox.ts';
import { drizzleDibiBox } from './drizzle.ts';

const db = drizzleDibiBox(createClient({ url, key }), { schema });
```

- `db.transaction()`은 쓸 수 없습니다. 대신 `db.batch([...])`를 씁니다(한 트랜잭션, 읽기 및 쓰기 키 필요).
- `drizzle-kit push`, `migrate`는 접속하지 못합니다. `drizzle-kit generate`로 만든 SQL을 `client.batch`로 적용합니다.

## Prisma

```ts
import { PrismaClient } from './generated/client.ts';
import { createClient } from './dibibox.ts';
import { PrismaDibiBox } from './prisma.ts';

const prisma = new PrismaClient({ adapter: new PrismaDibiBox(createClient({ url, key })) });
```

`schema.prisma`의 `provider`는 `sqlite`입니다. 마이그레이션 명령은 접속하지 못하므로 SQL을 `client.batch`로 적용합니다.

### 트랜잭션

HTTP 요청 여러 개를 한 트랜잭션으로 묶을 수 없습니다. 중첩 생성(`posts: { create }`)과 `$transaction`처럼 트랜잭션이 필요한 작업은 **기본으로 오류**를 냅니다.

```ts
new PrismaDibiBox(client, { transactions: 'ignore' });
```

`'ignore'`로 두면 실행은 되지만 **원자성이 없습니다.** 중간에 실패하면 앞의 문장은 남습니다. 함께 성공해야 하는 쓰기는 `client.batch`를 쓰세요.

## 한계

- 바이너리 값은 읽을 수 있지만 파라미터로 보낼 수 없습니다.
- 한 번에 받는 결과는 10,000행까지입니다.
