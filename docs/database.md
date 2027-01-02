[← README](../README.md)

# 데이터베이스, API, MCP

## HTTP API 쓰기

주소는 `https://db.example.com/api/{계정}/{데이터베이스}`이고, 데이터베이스 상세에서 발급한 키를 `Authorization: Bearer` 헤더에 넣습니다. 암호 DB는 로그인한 사용자의 접속 열쇠가 더 필요합니다([암호 DB](vault.md#내-서비스에서-쓰기)).

```bash
export DIBIBOX_URL=https://db.example.com/api/me/blog
export DIBIBOX_KEY=dbx_rw_...
```

조회는 `/query`입니다. 값은 SQL에 이어 붙이지 말고 `$이름` 파라미터로 넘깁니다.

```bash
curl "$DIBIBOX_URL/query" \
  -H "Authorization: Bearer $DIBIBOX_KEY" -H "Content-Type: application/json" \
  -d '{"sql": "SELECT id, title FROM posts WHERE draft = $draft", "params": {"draft": false}}'
```

```json
{ "columns": ["id", "title"], "rows": [[1, "첫 글"]], "ms": 1.07 }
```

쓰기는 `/exec`입니다.

```bash
curl "$DIBIBOX_URL/exec" \
  -H "Authorization: Bearer $DIBIBOX_KEY" -H "Content-Type: application/json" \
  -d '{"sql": "INSERT INTO posts (title) VALUES ($title)", "params": {"title": "첫 글"}}'
```

```json
{ "changes": 1, "lastInsertId": 1 }
```

함께 성공해야 하는 여러 문장은 `/batch`로 묶습니다. 하나라도 실패하면 전부 되돌립니다.

```bash
curl "$DIBIBOX_URL/batch" \
  -H "Authorization: Bearer $DIBIBOX_KEY" -H "Content-Type: application/json" \
  -d '{"statements": [
    {"sql": "UPDATE posts SET draft = 1 WHERE id = $id", "params": {"id": 1}},
    {"sql": "INSERT INTO posts (title) VALUES ($title)", "params": {"title": "둘째 글"}}
  ]}'
```

```json
{ "results": [{ "changes": 1, "lastInsertId": 0 }, { "changes": 1, "lastInsertId": 2 }] }
```

| 요청 | 본문 | 키 |
| --- | --- | --- |
| `POST /query` | `{sql, params}` | 읽기, 읽기 및 쓰기 |
| `POST /exec` | `{sql, params}` | 읽기 및 쓰기 |
| `POST /batch` | `{statements: [{sql, params}]}` | 읽기 및 쓰기 |
| `POST /migrate` | `{sql}` ([마이그레이션](#마이그레이션)) | 읽기 및 쓰기 |
| `GET /schema` | 없음 | 읽기, 읽기 및 쓰기 |

- `rows`는 `columns` 순서의 배열입니다. 바이너리 값은 `{"$base64": "..."}`로 옵니다.
- 오류는 `{"error": {"code": "SQL_ERROR", "message": "..."}}` 모양입니다.

## 테이블 관리

데이터베이스의 "테이블" 탭에서 테이블을 만들고, "구조" 화면에서 열을 더하거나 이름을 바꾸거나 지웁니다. 테이블의 이름 변경과 삭제, 뷰 삭제도 여기에서 합니다.

- 실행하기 전에 SQL을 보여 줍니다. 삭제는 이름을 따라 적어야 하며 되돌릴 수 없습니다.
- 열의 타입, 순서, 제약은 화면에서 바꿀 수 없습니다(SQLite는 테이블을 다시 만들어야 합니다). ORM이 만든 SQL을 `/migrate`로 적용해 바꿉니다. 행 편집은 SQL 실행에서 합니다.
- 기본 키이거나 인덱스, 중복 금지, 참조가 걸린 열은 SQLite가 삭제를 거절합니다.
- 나중에 더하는 열에는 기본 키와 중복 금지를 걸 수 없고, 필수 열은 기본값이 있어야 합니다.

"테이블" 탭의 **구조 SQL**은 데이터 없이 테이블, 인덱스, 뷰, 트리거를 만드는 SQL 파일을 내려받습니다. 빈 데이터베이스의 `/migrate`에 보내면 같은 구조가 됩니다(문장 500개까지). 테이블이 하나도 없으면 이 버튼은 보이지 않습니다.

## 다른 백엔드에서 쓰기

HTTP API라 어떤 언어에서든 부를 수 있습니다. TypeScript는 [client](../client/README.md)의 클라이언트와 Drizzle, Prisma 연결을 복사해 씁니다.

`/exec`, `/batch`는 `{changes, lastInsertId}`를 돌려주며, `RETURNING`처럼 행이 있는 문장은 `columns`, `rows`가 함께 옵니다. 2^53을 넘는 정수는 정확한 값을 지키려고 문자열로 돌려주며, 넘길 때도 문자열로 넘깁니다.

## 마이그레이션

`POST /api/{계정}/{데이터베이스}/migrate`에 `{sql}`로 여러 문장이 든 글을 보냅니다. 읽기 및 쓰기 키가 필요합니다. drizzle-kit이나 Prisma가 만든 파일을 그대로 보낼 수 있고, TypeScript에서는 [client.migrate](../client/README.md#마이그레이션)를 씁니다.

- MCP에서는 `migrate` 도구를 씁니다(읽기 및 쓰기 연결만). 데이터만 바꾸는 여러 문장은 `batch` 도구나 `POST /batch`로 보내며, 하나라도 실패하면 전부 되돌립니다. `dryRun: true`를 넣으면 사본에서 시험만 하고 데이터베이스는 바꾸지 않습니다.
- 응답은 `{statements, changes}`입니다. `changes`의 `created`, `altered`, `dropped`에 생기고, 정의가 바뀌고, 없어진 테이블·인덱스·뷰·트리거가 담깁니다. 이름을 바꾸면 없어진 것과 생긴 것으로 나옵니다. 데이터 변화는 담지 않습니다.
- 한 묶음으로 실행합니다. 실패하거나 외래 키 참조가 새로 깨지면 전부 되돌립니다. 문장은 500개까지, 실행 시간은 60초까지입니다.
- 실행하는 동안 그 데이터베이스의 다른 요청은 기다립니다.
- 적용한 파일을 기록하지 않으니 같은 파일을 두 번 보내지 마세요.
- 성공하면 직전 상태를 데이터베이스마다 하나(`.before-migrate` 파일) 남깁니다. "백업과 삭제" 탭에서 되돌립니다. 전체 백업에는 담지 않습니다.

## API

문서는 `/api/docs`, 에이전트 안내는 [SKILL.md](../SKILL.md)에 있습니다.

MCP로 연결하면 이 안내가 함께 전달됩니다(연결할 때 핵심 안내, `read_guide` 도구와 `dibibox://guide` 리소스로 전체 안내). 데이터베이스 상세의 API 키 탭에서는 주소가 채워진 스킬 파일을 받을 수 있습니다.

## 데이터베이스별 API 문서

데이터베이스 상세의 "API 문서" 버튼을 누르면 그 데이터베이스의 테이블과 열, 테이블별 SQL 예시가 담긴 문서가 열립니다. 로그인해야 볼 수 있고, 구조를 바꾼 뒤 다시 열면 반영됩니다. 개발 도구에는 API 키를 헤더에 넣어 `GET /api/{계정}/{디비}/openapi.json`(OpenAPI 3)을 읽게 합니다.

## MCP 인증

MCP 주소는 `/api/계정명/디비이름/mcp`이고, 일반 DB는 두 가지로 인증합니다. [암호 DB](vault.md#mcp-연결)는 MCP용 키로만 연결합니다.

- **API 키:** `Authorization: Bearer 키` 헤더를 넣습니다.
- **OAuth:** 헤더 없이 주소만 등록하면 브라우저에서 로그인하고 권한(읽기, 읽기 및 쓰기)을 골라 허용합니다. 연결한 앱은 DB 상세의 API 키 탭에서 끊습니다.

OAuth 주소는 `ORIGIN`을 기준으로 만듭니다. 다른 기기나 웹 서비스에서 연결하려면 `ORIGIN`을 밖에서 접속하는 HTTPS 주소로 지정하세요.

## 성능 측정

**설정** 메뉴의 "성능 측정" 탭에서 이 서버가 초당 몇 건을 처리하는지 재고, 서비스 종류별로 동시에 몇 명까지 쓸 수 있는지 어림해 보여 줍니다. 임시 데이터베이스로 읽기, 쓰기, 섞은 요청을 약 30초 동안 보낸 뒤 지우며, 결과는 서버의 데이터 폴더(`benchmarks.json`, `benchmark-condition.json`)에 각각 최근 10개를 남기며 백업에는 담지 않습니다. 화면에서 마크다운으로 내려받거나 기록을 초기화할 수 있습니다.

- "내 조건으로 시험"에 가장 몰릴 때의 동시 사용자 수, 화면 간격, 쿼리 수, 저장 비율을 넣으면 그 속도 그대로 요청을 보내 보고 여유, 주의, 부족을 판정합니다.
- 측정하는 동안에는 운영 중인 서비스가 느려질 수 있고, 백업과 복구를 할 수 없습니다.
- 서버 안에서 잰 값이라 네트워크 시간은 빠지며, 가벼운 쿼리로 잰 상한에 가깝습니다.

### 저사양 서버에서 잰 값

Intel N100 미니 PC(4코어, NVMe SSD, Ubuntu 24.04, Bun 1.4.5)에서 100만 행짜리 테이블 하나로 잰 값입니다. 같은 컴퓨터 안에서 HTTP로 호출해 네트워크와 HTTPS 시간은 빠져 있습니다.

| 요청 | 동시 요청 | 초당 처리 | 응답 시간(중앙값 / p99) |
| --- | --- | --- | --- |
| `id`로 한 행 읽기 | 1 | 약 930건 | 1.0 ms / 2.3 ms |
| `id`로 한 행 읽기 | 10 | 약 3,000건 | 3.1 ms / 6.5 ms |
| 한 행 넣기 | 1 | 약 100건 | 9.3 ms / 12 ms |
| 한 행 넣기 | 10 | 약 330건 | 23 ms / 156 ms |

- 100만 행을 모두 훑어 묶고 정렬하는 조회는 약 150 ms, 1만 행을 돌려받는 조회는 약 20 ms 걸렸습니다.
- 메모리는 시작할 때 약 50 MB, 요청이 몰릴 때 약 230 MB를 썼습니다.
- 실패한 요청은 없었습니다. 서버, 디스크, 데이터 모양에 따라 값은 달라집니다.
