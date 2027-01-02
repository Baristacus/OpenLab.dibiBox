<p align="center">
	<img src="docs/logo.svg" alt="dibiBox 로고" width="96" height="96">
</p>

<h1 align="center">dibiBox (디비박스)</h1>

<p align="center">
	<a href="https://git.baristacus.kr/Baristacus/OpenLab.dibiBox/releases"><img src="docs/badges/version.svg" alt="버전 0.2.0"></a>
	<a href="LICENSE"><img src="docs/badges/license.svg" alt="MIT 라이선스"></a>
	<a href="https://bun.com"><img src="docs/badges/bun.svg" alt="Bun 1.4 이상"></a>
	<img src="docs/badges/platform.svg" alt="macOS, Linux, Windows">
</p>

계정별·프로젝트별 SQLite DB를 따로 두고, DB마다 키를 발급해 HTTP API와 MCP로 접속하는(MCP는 OAuth 로그인도 되는) 가벼운 셀프호스팅 DB 서버입니다.

**내 서버에 두는 작은 DB 상자.** 개인 프로젝트에 필요한 데이터베이스와 파일 저장소를 내 서버에서 가볍게 꺼내 씁니다.

<p align="center">
	<img src="docs/screenshots/database.png" alt="데이터베이스의 테이블 화면" width="100%">
</p>

새 프로젝트를 시작할 때마다 데이터베이스 서버를 세우고 저장소를 붙이는 일이 반복됐습니다. 데이터베이스는 상자에 하나씩 담아 두고, 필요할 때 주소와 키만 받아 쓰면 앱은 배포만 신경 쓰면 됩니다.

- **덜어낸 것:** 범용 인증 서비스(소셜 로그인, 이메일 인증 등), 특정 프레임워크에 묶이는 SDK
- **남긴 것:** 프로젝트별 SQLite 데이터베이스, 접속 주소, 데이터베이스별 API 키, AI가 바로 쓰는 MCP, S3 호환 파일 저장소

PocketBase나 Supabase가 인증까지 갖춘 백엔드라면, dibiBox는 데이터베이스와 파일만 맡습니다. 인증과 프레임워크는 원하는 것을 고르면 됩니다. 예외는 [암호 DB](docs/vault.md)입니다. 사용자마다 데이터를 잠그려면 누구인지 알아야 해서, 이 종류만 아이디와 비밀번호 로그인을 dibiBox가 맡습니다.

**웹 서버 기능은 없습니다.** 웹사이트나 앱은 올려 실행할 수 없습니다. 앱은 원하는 곳에 배포하고, dibiBox에는 데이터와 파일만 둡니다.

**일반 데이터베이스 파일은 암호화하지 않습니다.** 서버와 백업 파일을 잘 지켜야 합니다. 값을 사용자마다 잠가 저장하려면 [암호 DB](docs/vault.md)를 만듭니다.

## 주요 기능

- **데이터베이스:** 계정과 프로젝트마다 SQLite 파일을 따로 두고, 화면에서 테이블을 만들고 SQL을 실행합니다.
- **접속:** 데이터베이스마다 읽기, 읽기 및 쓰기 키를 발급해 HTTP API로 부릅니다. TypeScript 클라이언트와 Drizzle, Prisma 연결 파일이 있습니다.
- **MCP:** AI 도구를 API 키나 OAuth 로그인으로 연결합니다.
- **암호 DB:** 값을 사용자마다 다른 열쇠로 잠급니다. 가입과 로그인을 dibiBox가 맡습니다.
- **파일 저장소:** S3 호환 저장소를 내장하고, Garage도 연결합니다.
- **백업:** 데이터베이스 하나나 서버 전체를 백업하고 되돌립니다.
- **로그인:** 비밀번호나 OIDC(Pocket ID 등)로 관리 화면에 들어갑니다.

## 화면

**SQL 실행**

<img src="docs/screenshots/sql.png" alt="SQL을 실행해 결과를 보는 화면" width="100%">

**파일 저장소**

<img src="docs/screenshots/storage.png" alt="파일 저장소의 파일 목록 화면" width="100%">

**암호 DB**

테이블 구조는 관리 화면이나 [구조 API](docs/vault.md#코드로-테이블-만들기)로 정하고, 저장한 값은 관리자도 볼 수 없습니다.

<img src="docs/screenshots/vault-tables.png" alt="암호 DB의 테이블 구조 화면" width="100%">

<img src="docs/screenshots/vault-new.png" alt="암호 DB를 만들며 마스터 계정을 정하는 창" width="100%">

## 내려받기

**[최신 릴리스 내려받기](https://git.baristacus.kr/Baristacus/OpenLab.dibiBox/releases/latest)**

릴리스 설명과 압축파일은 위 저장소에만 올립니다. 다른 곳의 미러에는 코드와 태그만 있습니다.

## 빠른 시작

[릴리스](https://git.baristacus.kr/Baristacus/OpenLab.dibiBox/releases/latest)의 압축파일을 받았다면 [Bun](https://bun.com) 1.4 이상만 있으면 됩니다.

```bash
unzip dibibox-0.2.0.zip
cd dibibox-0.2.0
cp .env.example .env
bun run start
```

브라우저에서 <http://127.0.0.1:30100> 을 열고 첫 계정을 만듭니다. 윈도우, 업데이트, 서비스 등록, HTTPS는 [설치와 설정](docs/install.md)에 있습니다.

## AI 에이전트에게 설치 맡기기

Claude Code 같은 AI 에이전트를 쓴다면 파일을 직접 받지 않아도 됩니다. 아래 문장을 그대로 붙여 넣습니다.

```
https://git.baristacus.kr/Baristacus/OpenLab.dibiBox 의 INSTALL.md를 읽고 dibiBox를 설치해 줘.
```

에이전트가 최신 릴리스를 받고, 설치할 곳(이 컴퓨터나 홈서버), 접속 범위, 부팅할 때 자동 실행할지, 데이터 위치를 묻고 그에 맞춰 설치합니다. 비밀번호는 묻지 않으며, 첫 계정은 브라우저에서 직접 만듭니다. 관리자 권한이 필요한 명령은 실행하기 전에 확인해 주세요. 자세한 순서는 [INSTALL.md](INSTALL.md)에 있습니다.

## 문서

| 문서 | 내용 |
| --- | --- |
| [설치와 설정](docs/install.md) | 압축파일 설치와 업데이트, 서비스 배포, HTTPS, 환경 변수 |
| [데이터베이스, API, MCP](docs/database.md) | 테이블 관리, HTTP API, 마이그레이션, MCP 인증, 성능 |
| [암호 DB](docs/vault.md) | 일반 DB와 다른 점, 구조 API, 로그인, 지켜 주는 범위 |
| [파일 저장소](docs/storage.md) | dibiBox 저장소, 공개 읽기, Garage |
| [백업, 로그인, 운영](docs/operations.md) | 데이터와 전체 백업, 비밀번호와 OIDC 로그인, 알아 둘 점 |
| [클라이언트](client/README.md) | TypeScript 클라이언트, Drizzle, Prisma, 첨부 파일 암호화 |

## 지원

개인 프로젝트라 버그 제보와 수정 요청은 받지 않습니다. MIT 라이선스이니 자유롭게 가져다 고쳐 쓰세요. 다시 배포할 때는 저작권 표시와 [LICENSE](LICENSE) 전문을 함께 남겨 주세요.

## 라이선스

MIT 라이선스입니다. 상업적 이용을 포함해 자유롭게 쓰고, 고치고, 다시 배포할 수 있습니다. 배포할 때는 저작권 표시(Copyright (c) 2026 Baristacus)와 라이선스 전문을 함께 남겨야 합니다. 보증은 없습니다. 정확한 조건은 [LICENSE](LICENSE)의 영어 원문을 따릅니다.

글꼴 SUIT는 SIL Open Font License를 따릅니다(`src/lib/assets/fonts/SUIT-LICENSE.txt`).
