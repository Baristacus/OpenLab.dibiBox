# dibiBox (디비박스)

계정별·프로젝트별 SQLite DB를 따로 두고, DB마다 키를 발급해 HTTP API와 MCP로 접속하는(MCP는 OAuth 로그인도 되는) 가벼운 셀프호스팅 DB 서버입니다.

## 실행

[Bun](https://bun.com) 1.4 이상이 필요합니다.

```bash
bun install
bun run build
bun run start
```

브라우저에서 <http://127.0.0.1:30100> 을 열고 첫 계정을 만듭니다. 계정은 하나만 만듭니다.

개발할 때는 `bun run dev`, 검사는 `bun run check`, 테스트는 `bun run test`입니다.

## 설정 (환경 변수)

| 이름 | 기본값 | 설명 |
|---|---|---|
| `PORT` | `30100` | 포트 |
| `HOST` | `127.0.0.1` | 받는 주소. 바깥에서 접속하려면 바꿉니다 |
| `ORIGIN` | `http://127.0.0.1:$PORT` | 브라우저에서 접속하는 주소. 도메인이나 다른 IP로 접속하면 반드시 지정합니다 |
| `DIBIBOX_DATA_DIR` | `./data` | 데이터 폴더 |
| `BODY_SIZE_LIMIT` | `512M` | 복원 파일 등 요청 크기 상한 |

바깥에 열 때는 HTTPS를 앞에 두고, 첫 계정을 먼저 만든 뒤에 여세요.

## 데이터와 백업

- `data/system.db`: 계정, DB 목록, 키 해시, 로그인 세션, OAuth 연결
- `data/{계정명}/{디비이름}.db`: DB 파일 (암호화하지 않습니다)

DB 하나는 관리 화면에서 받고 되돌립니다. 전체를 옮길 때는 서버를 끄고 데이터 폴더를 통째로 복사합니다.

## API

문서는 `/api/docs`, 에이전트 안내는 [SKILL.md](SKILL.md)에 있습니다.

## MCP 인증

MCP 주소는 `/api/계정명/디비이름/mcp`이고, 두 가지로 인증합니다.

- **API 키:** `Authorization: Bearer 키` 헤더를 넣습니다.
- **OAuth:** 헤더 없이 주소만 등록하면 브라우저에서 로그인하고 권한(읽기, 읽기 및 쓰기)을 골라 허용합니다. 연결한 앱은 DB 상세의 API 키 탭에서 끊습니다.

OAuth 주소는 `ORIGIN`을 기준으로 만듭니다. 다른 기기나 웹 서비스에서 연결하려면 `ORIGIN`을 밖에서 접속하는 HTTPS 주소로 지정하세요.

## 알아 둘 점

- SQL은 요청을 받은 순서대로 처리합니다. 오래 걸리는 쿼리 하나가 다른 요청을 기다리게 합니다.
- 로그인은 5번 실패하면 10분 동안 막습니다. 리버스 프록시 뒤에서는 접속 주소가 하나로 보이므로 어댑터의 `ADDRESS_HEADER`를 설정하세요.

## 라이선스

MIT. 글꼴 SUIT는 SIL Open Font License를 따릅니다(`src/lib/assets/fonts/SUIT-LICENSE.txt`).
