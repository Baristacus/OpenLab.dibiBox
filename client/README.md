# dibiBox 클라이언트

다른 백엔드에서 dibiBox를 쓰기 위한 TypeScript 파일입니다. npm 패키지가 아니므로 필요한 파일을 내 프로젝트에 복사해 씁니다(예: `src/lib/server/`).

| 파일         | 용도                  | 필요한 패키지                 |
| ------------ | --------------------- | ----------------------------- |
| `dibibox.ts` | 기본 클라이언트(필수) | 없음                          |
| `drizzle.ts` | Drizzle ORM 0.45      | `drizzle-orm`                 |
| `prisma.ts`  | Prisma ORM 7          | `@prisma/driver-adapter-utils` |
| `files.ts`   | 첨부 파일 암호화      | 없음                          |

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

## 암호 DB

테이블은 `db.applyStructure(구조, { dryRun })`로 만들 수 있고 `db.structure()`로 확인합니다. 없는 테이블과 열만 만듭니다. 관리 화면에서 허용해야 하며, 형식은 [암호 DB 문서](../docs/vault.md#코드로-테이블-만들기)에 있습니다.

DB 키(`dbx_rw_`)로 클라이언트를 만들고, 로그인해 받은 접속 열쇠로 `as()`를 부릅니다. 그 뒤의 `query`, `exec`는 그 사용자의 행만 다룹니다.

```ts
const site = createClient({ url, key: process.env.DIBIBOX_KEY! });

const { recoveryKey } = await site.auth.signup('gildong', password); // 복구 키는 사용자에게 바로 보여 줍니다.
const { token } = await site.auth.login('gildong', password); // 서비스의 세션에 담아 둡니다.

const db = site.as(token);
await db.exec('INSERT INTO memos (body) VALUES ($body)', { body: '첫 메모' });
await db.all('SELECT * FROM memos');

await db.auth.changePassword(password, newPassword); // 지금 로그인만 남습니다.
await db.auth.changeLogin(newPassword, 'gildong@example.com'); // 마스터 계정은 바꿀 수 없습니다.

const { key } = await db.auth.createKey(newPassword, { label: 'AI', write: false }); // MCP용 키
await db.auth.keys();
await db.auth.me(); // 로그인이 풀렸으면 code가 SESSION_EXPIRED
await db.auth.logout();
```

- `batch`는 일반 DB처럼 씁니다(`lastInsertId`는 없습니다). `migrate`는 쓸 수 없습니다.
- Drizzle은 비운 열에 `null`을 보냅니다. `id`는 `text('id').primaryKey().$defaultFn(() => Bun.randomUUIDv7())`처럼 직접 만들고, `user_id`는 스키마에 넣지 않습니다.

## 첨부 파일 암호화

암호 DB는 파일을 보관하지 않습니다. `files.ts`로 파일을 암호화해 파일 저장소에 올리고, 돌려받은 열쇠와 원래 이름은 암호 DB에 저장합니다. API 키를 쓰지 않아 서버와 브라우저에서 모두 동작합니다.

```ts
import { decrypt, encrypt } from './files.ts';

const { key, data } = await encrypt(file); // data를 S3 API로 올리고 key를 암호 DB에 저장합니다.
const plain = await decrypt(downloaded, key); // 열쇠가 다르거나 파일이 바뀌었으면 오류를 던집니다.
```

- 큰 파일은 전체를 메모리에 올리지 않도록 `createEncryptor()`, `createDecryptor(key)`의 흐름을 `pipeThrough`로 씁니다. 암호화한 뒤의 크기는 `encryptedSize(원본 크기)`입니다.
- 흐름으로 풀 때 잘린 파일은 끝에 가서야 오류가 납니다. 오류 없이 끝나기 전의 결과는 완성된 파일로 쓰지 마세요.
- 암호화를 하는 곳에서는 평문이 보입니다. 서비스의 서버가 파일을 보지 않아야 하면 브라우저에서 암호화하세요.
- 저장소의 객체 이름에는 원래 파일 이름 대신 무작위 값을 쓰세요. 이름과 크기는 암호화되지 않습니다.
- 암호 DB의 행을 지워도 저장소의 파일은 남습니다. 함께 지워 주세요.

## Drizzle

```ts
import { createClient } from './dibibox.ts';
import { drizzleDibiBox } from './drizzle.ts';

const db = drizzleDibiBox(createClient({ url, key }), { schema });
```

- `db.transaction()`은 쓸 수 없습니다. 대신 `db.batch([...])`를 씁니다(한 트랜잭션, 읽기 및 쓰기 키 필요).
- `drizzle-kit push`, `migrate`는 접속하지 못합니다. `drizzle-kit generate`로 만든 SQL을 [`client.migrate`](#마이그레이션)로 적용합니다.

## Prisma

```ts
import { PrismaClient } from './generated/client.ts';
import { createClient } from './dibibox.ts';
import { PrismaDibiBox } from './prisma.ts';

const prisma = new PrismaClient({ adapter: new PrismaDibiBox(createClient({ url, key })) });
```

`schema.prisma`의 `provider`는 `sqlite`입니다. 마이그레이션 명령은 접속하지 못하므로 만든 SQL을 [`client.migrate`](#마이그레이션)로 적용합니다.

### 트랜잭션

HTTP 요청 여러 개를 한 트랜잭션으로 묶을 수 없습니다. 중첩 생성(`posts: { create }`)과 `$transaction`처럼 트랜잭션이 필요한 작업은 **기본으로 오류**를 냅니다.

```ts
new PrismaDibiBox(client, { transactions: 'ignore' });
```

`'ignore'`로 두면 실행은 되지만 **원자성이 없습니다.** 중간에 실패하면 앞의 문장은 남습니다. 함께 성공해야 하는 쓰기는 `client.batch`를 쓰세요.

## 마이그레이션

도구가 만든 SQL 파일을 그대로 넘깁니다. 읽기 및 쓰기 키가 필요합니다.

```ts
import { readFileSync } from 'node:fs';

await client.migrate(readFileSync('drizzle/0001_name.sql', 'utf8'));
```

- 파일의 문장을 한 묶음으로 실행하며, 하나라도 실패하면 전부 되돌립니다.
- 외래 키를 끄고 실행한 뒤 참조를 검사합니다. 열 타입을 바꾸려고 테이블을 다시 만들어도 연결된 행이 지워지지 않고, 참조가 깨지면 되돌립니다. 대신 `ON DELETE CASCADE` 같은 연쇄 동작은 일어나지 않습니다. 파일 속 `PRAGMA foreign_keys`는 건너뜁니다.
- **적용한 파일을 기록하지 않습니다.** 같은 파일을 두 번 적용하지 마세요.
- **테이블을 다시 만들면 그 테이블의 트리거가 사라집니다.** 적용하기 전에 SQL을 읽어 보세요. 열이나 테이블을 지우는 SQL은 데이터도 지웁니다.
- 적용 직전 상태는 데이터베이스의 "백업과 삭제" 탭에서 되돌립니다. 가장 최근 것 하나만 남습니다.
- 마이그레이션 SQL을 `batch`로 적용하지 마세요. 테이블을 다시 만드는 SQL이면 연결된 행이 지워질 수 있습니다.

## 한계

- 바이너리 값은 읽을 수 있지만 파라미터로 보낼 수 없습니다.
- 한 번에 받는 결과는 10,000행까지입니다.
