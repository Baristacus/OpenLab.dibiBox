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

PocketBase나 Supabase가 인증까지 갖춘 백엔드라면, dibiBox는 데이터베이스와 파일만 맡습니다. 인증과 프레임워크는 원하는 것을 고르면 됩니다. 예외는 [암호 DB](#암호-db)입니다. 사용자마다 데이터를 잠그려면 누구인지 알아야 해서, 이 종류만 아이디와 비밀번호 로그인을 dibiBox가 맡습니다.

**웹 서버 기능은 없습니다.** 웹사이트나 앱은 올려 실행할 수 없습니다. 앱은 원하는 곳에 배포하고, dibiBox에는 데이터와 파일만 둡니다.

**일반 데이터베이스 파일은 암호화하지 않습니다.** 서버와 백업 파일을 잘 지켜야 합니다. 값을 사용자마다 잠가 저장하려면 [암호 DB](#암호-db)를 만듭니다.

## 화면

**SQL 실행**

<img src="docs/screenshots/sql.png" alt="SQL을 실행해 결과를 보는 화면" width="100%">

**파일 저장소**

<img src="docs/screenshots/storage.png" alt="파일 저장소의 파일 목록 화면" width="100%">

**암호 DB**

테이블 구조는 관리 화면이나 [구조 API](#코드로-테이블-만들기)로 정하고, 저장한 값은 관리자도 볼 수 없습니다.

<img src="docs/screenshots/vault-tables.png" alt="암호 DB의 테이블 구조 화면" width="100%">

<img src="docs/screenshots/vault-new.png" alt="암호 DB를 만들며 마스터 계정을 정하는 창" width="100%">

## 내려받기

**[최신 릴리스 내려받기](https://git.baristacus.kr/Baristacus/OpenLab.dibiBox/releases/latest)**

릴리스 설명과 압축파일은 위 저장소에만 올립니다. 다른 곳의 미러에는 코드와 태그만 있습니다.

## AI 에이전트에게 설치 맡기기

Claude Code 같은 AI 에이전트를 쓴다면 파일을 직접 받지 않아도 됩니다. 아래 문장을 그대로 붙여 넣습니다.

```
https://git.baristacus.kr/Baristacus/OpenLab.dibiBox 의 INSTALL.md를 읽고 dibiBox를 설치해 줘.
```

에이전트가 최신 릴리스를 받고, 설치할 곳(이 컴퓨터나 홈서버), 접속 범위, 부팅할 때 자동 실행할지, 데이터 위치를 묻고 그에 맞춰 설치합니다. 비밀번호는 묻지 않으며, 첫 계정은 브라우저에서 직접 만듭니다. 관리자 권한이 필요한 명령은 실행하기 전에 확인해 주세요. 자세한 순서는 [INSTALL.md](INSTALL.md)에 있습니다.

## 압축파일로 설치

[릴리스](https://git.baristacus.kr/Baristacus/OpenLab.dibiBox/releases/latest)에서 `dibibox-<버전>.zip`을 받았다면 [Bun](https://bun.com) 1.4 이상만 있으면 됩니다. 패키지 설치 없이 바로 실행합니다. Linux는 `unzip`이 필요합니다.

macOS와 Linux:

```bash
unzip dibibox-0.2.0.zip
cd dibibox-0.2.0
cp .env.example .env
bun run start
```

윈도우(PowerShell):

```powershell
Expand-Archive dibibox-0.2.0.zip .
cd dibibox-0.2.0
copy .env.example .env
bun run start
```

브라우저에서 <http://127.0.0.1:30100> 을 열고 첫 계정을 만듭니다. 계정은 하나만 만듭니다. 로그인한 뒤 사이드바의 **사용 설명서**에서 화면 사용법과 연결 예시를 볼 수 있습니다.

#### 압축파일 설치를 새 버전으로 바꾸기

**같은 폴더에 덮어쓰면 됩니다.** 압축파일에는 `.env`와 `data`가 없어서 설정과 데이터는 그대로 남습니다.

서버를 끄고 `data` 폴더를 복사해 둔 다음, 설치한 폴더에서 이전 `build`와 `client`를 지우고 새 파일을 풉니다. 아래는 macOS와 Linux에서 새 압축파일을 설치한 폴더의 바로 위에 받은 경우입니다. `<설치한 폴더>`와 `<버전>`은 실제 이름으로 바꿉니다.

```bash
cd <설치한 폴더>
cp -a data ../dibibox-data.bak
rm -rf build client
unzip -q ../dibibox-<버전>.zip -d ../dibibox-new
cp -a ../dibibox-new/dibibox-<버전>/. .
rm -rf ../dibibox-new
```

그런 다음 서버를 다시 시작합니다. 데이터를 프로그램 폴더 밖에 두고 싶으면 `.env`의 `DIBIBOX_DATA_DIR`에 절대 경로를 적습니다. 선택 사항이며, 적었다면 위에서 `data` 대신 그 폴더를 복사합니다.

서비스로 등록하려면 아래 [서비스로 배포](#서비스로-배포)의 2번부터 따르고, `WorkingDirectory`를 설치한 폴더로 바꿉니다.

압축파일은 저장소에서 `bun run release`로 만듭니다. `dist/`에 생깁니다. Linux에서 만들려면 `zip`이 있어야 합니다.

## 서비스로 배포

서버에서 빌드한 뒤 Linux는 systemd, macOS는 launchd에 등록합니다. 아래 예시의 `USER`, 경로, `https://db.example.com`은 내 환경에 맞게 바꿉니다.

### 1. 내려받아 빌드

```bash
git clone https://git.baristacus.kr/Baristacus/OpenLab.dibiBox.git ~/dibibox
cd ~/dibibox
bun install --frozen-lockfile
bun run build
mkdir -p ~/dibibox-data
```

- 빌드 결과(`build/`)는 이 폴더에서 그대로 실행합니다.
- 데이터 폴더는 코드 폴더 밖에 둡니다. 다시 받거나 빌드해도 데이터에 손대지 않게 됩니다.

### 2. 설정 파일 만들기

```bash
cp .env.example .env
```

`.env`를 열어 적어도 `ORIGIN`(브라우저 주소창에 넣는 주소)과 `DIBIBOX_DATA_DIR`(위에서 만든 폴더의 절대 경로)를 고칩니다. 각 값의 뜻은 파일 안에 적혀 있습니다.

서비스에서는 `bun run start` 대신 **`bun ./build`를 직접 실행합니다.** `bun run`을 거치면 중지할 때 서버 프로세스가 남을 수 있습니다. 직접 실행해도 작업 폴더의 `.env`는 읽습니다. bun의 절대 경로는 `command -v bun`으로 확인합니다.

### 3-A. Linux (systemd)

`/etc/systemd/system/dibibox.service`:

```ini
[Unit]
Description=dibiBox
After=network.target

[Service]
Type=simple
User=USER
WorkingDirectory=/home/USER/dibibox
ExecStart=/home/USER/.bun/bin/bun ./build
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now dibibox
```

| 할 일     | 명령                             |
| --------- | -------------------------------- |
| 상태      | `systemctl status dibibox`       |
| 로그      | `journalctl -u dibibox -f`       |
| 다시 시작 | `sudo systemctl restart dibibox` |
| 중지      | `sudo systemctl stop dibibox`    |

### 3-B. macOS (launchd)

`/Library/LaunchDaemons/dibibox.plist`:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key><string>dibibox</string>
	<key>UserName</key><string>USER</string>
	<key>WorkingDirectory</key><string>/Users/USER/dibibox</string>
	<key>ProgramArguments</key>
	<array>
		<string>/Users/USER/.bun/bin/bun</string>
		<string>./build</string>
	</array>
	<key>RunAtLoad</key><true/>
	<key>KeepAlive</key><true/>
	<key>StandardOutPath</key><string>/Users/USER/dibibox-data/server.log</string>
	<key>StandardErrorPath</key><string>/Users/USER/dibibox-data/server.log</string>
</dict>
</plist>
```

```bash
sudo chown root:wheel /Library/LaunchDaemons/dibibox.plist
sudo launchctl bootstrap system /Library/LaunchDaemons/dibibox.plist
```

| 할 일     | 명령                                         |
| --------- | -------------------------------------------- |
| 상태      | `sudo launchctl print system/dibibox`        |
| 로그      | `tail -f ~/dibibox-data/server.log`          |
| 다시 시작 | `sudo launchctl kickstart -k system/dibibox` |
| 중지      | `sudo launchctl bootout system/dibibox`      |

### 4. HTTPS 붙이기

키와 비밀번호가 오가므로 다른 기기에서 접속하려면 HTTPS를 앞에 둡니다. [Caddy](https://caddyserver.com)를 쓰면 `Caddyfile`은 이렇게 됩니다.

```
db.example.com {
	reverse_proxy 127.0.0.1:30100
}
```

**프록시를 쓰면 `.env`의 `ADDRESS_HEADER=X-Forwarded-For` 줄의 주석을 꼭 푸세요.** 풀지 않으면 모든 접속자가 프록시 주소 하나로 보여서, 다른 사람이 비밀번호를 5번 틀리면 **내 로그인도 10분 동안 막힙니다**(백업 내려받기와 복구의 비밀번호 확인 포함). 이때 앱 포트는 `HOST=127.0.0.1`로 두어 프록시만 접속하게 합니다. 프록시 없이 직접 받을 때는 이 줄을 넣지 마세요. 누구나 이 헤더를 꾸밀 수 있습니다.

### 5. 첫 계정 만들기

**계정이 없는 동안에는 접속한 누구나 첫 계정을 만들 수 있습니다.** 바깥에 열기 전에 브라우저로 접속해 계정부터 만드세요.

### 6. 새 버전으로 바꾸기

서버를 끄고 데이터 폴더를 복사해 둔 다음 다시 빌드합니다. 실행 중에 빌드하면 돌고 있는 서버의 파일이 바뀝니다. 아래는 Linux 예시이고, macOS에서는 중지와 시작 명령만 위 표의 `bootout`, `bootstrap`으로 바꿉니다.

```bash
sudo systemctl stop dibibox
cp -a ~/dibibox-data ~/dibibox-data.bak-$(date +%Y%m%d)
cd ~/dibibox
git pull
bun install --frozen-lockfile
bun run build
sudo systemctl start dibibox
```

## 소스에서 실행

[Bun](https://bun.com) 1.4 이상이 필요합니다.

```bash
bun install
bun run build
bun run start
```

브라우저에서 <http://127.0.0.1:30100> 을 열고 첫 계정을 만듭니다. 계정은 하나만 만듭니다.

개발할 때는 `bun run dev`, 검사는 `bun run check`, 테스트는 `bun run test`입니다.

로그인한 뒤 사이드바의 **사용 설명서**에서 화면 사용법과 연결 예시를 볼 수 있습니다.

## 설정 (환경 변수)

[.env.example](.env.example)을 `.env`로 복사해 쓰거나, 셸이나 서비스 설정에서 지정합니다. `.env`는 개발 서버(`bun run dev`)에도 적용됩니다.

| 이름                       | 기본값                   | 설명                                                                        |
| -------------------------- | ------------------------ | --------------------------------------------------------------------------- |
| `PORT`                     | `30100`                  | 포트                                                                        |
| `HOST`                     | `127.0.0.1`              | 받는 주소. 바깥에서 접속하려면 바꿉니다                                     |
| `ORIGIN`                   | `http://127.0.0.1:$PORT` | 브라우저에서 접속하는 주소. 도메인이나 다른 IP로 접속하면 반드시 지정합니다 |
| `DIBIBOX_DATA_DIR`         | `./data`                 | 데이터 폴더                                                                 |
| `BODY_SIZE_LIMIT`          | `512M`                   | 로그인한 화면과 dibiBox 저장소 업로드의 요청 크기 상한                         |
| `DIBIBOX_MAX_UPLOAD_MB`    | `50`                     | dibiBox 저장소에 올리는 파일 하나의 최대 크기(MB)                              |
| `DIBIBOX_QUERY_TIMEOUT_MS` | `10000`                  | SQL 하나(`/batch`는 묶음 전체)의 실행 시간 제한(밀리초)                     |
| `DIBIBOX_VAULT_TIMEOUT_MS` | `30000`                  | 암호 DB의 요청 하나의 실행 시간 제한(밀리초)                                |
| `DIBIBOX_VAULT_MEMORY_MB`  | `512`                    | 암호 DB를 실행하는 프로세스 하나의 메모리 제한(MB)                          |

바깥에 열 때는 HTTPS를 앞에 두고, 첫 계정을 먼저 만든 뒤에 여세요.

로그인하지 않은 요청의 본문은 `BODY_SIZE_LIMIT`과 상관없이 작게 제한합니다(`/api`는 16MB, 그 밖은 64KB). 크기(`Content-Length`)를 알리지 않는 요청은 받지 않습니다. 새 버킷의 용량 제한은 1GB이며, 만들 때나 버킷 화면에서 바꿉니다. 0이나 빈 값은 제한 없음입니다. 제한을 없애면 쓰기 키를 가진 앱이 디스크를 채울 수 있습니다.

SQL은 서버와 분리된 프로세스(최대 4개)에서 실행합니다. 시간 제한을 넘기면 그 프로세스를 끝내고 `QUERY_TIMEOUT`(408)으로 답하며, 쓰던 내용은 되돌립니다. 데이터베이스 하나는 동시에 3개까지만 실행해, 느린 조회가 있어도 다른 데이터베이스는 응답합니다.

## 테이블 관리

데이터베이스의 "테이블" 탭에서 테이블을 만들고, "구조" 화면에서 열을 더하거나 이름을 바꾸거나 지웁니다. 테이블의 이름 변경과 삭제, 뷰 삭제도 여기에서 합니다.

- 실행하기 전에 SQL을 보여 줍니다. 삭제는 이름을 따라 적어야 하며 되돌릴 수 없습니다.
- 열의 타입, 순서, 제약은 화면에서 바꿀 수 없습니다(SQLite는 테이블을 다시 만들어야 합니다). ORM이 만든 SQL을 `/migrate`로 적용해 바꿉니다. 행 편집은 SQL 실행에서 합니다.
- 기본 키이거나 인덱스, 중복 금지, 참조가 걸린 열은 SQLite가 삭제를 거절합니다.
- 나중에 더하는 열에는 기본 키와 중복 금지를 걸 수 없고, 필수 열은 기본값이 있어야 합니다.

"테이블" 탭의 **구조 SQL**은 데이터 없이 테이블, 인덱스, 뷰, 트리거를 만드는 SQL 파일을 내려받습니다. 빈 데이터베이스의 `/migrate`에 보내면 같은 구조가 됩니다(문장 500개까지). 테이블이 하나도 없으면 이 버튼은 보이지 않습니다.

## 암호 DB

값을 사용자마다 따로 잠가 저장하는 SQLite 데이터베이스입니다. 회원이 있는 서비스에서 남이(관리자 포함) 읽으면 안 되는 데이터를 둘 때 씁니다. 데이터베이스를 만들 때 종류를 고르며, 나중에 바꿀 수 없습니다.

### 어디에 쓰면 좋은가요

기준은 하나입니다. **운영자나 다른 사람이 읽어야 하면 일반 DB, 본인만 읽으면 암호 DB**입니다.

| 암호 DB가 맞는 곳 | 일반 DB가 맞는 곳 |
| --- | --- |
| 가계부, 자산 기록 | 쇼핑몰 주문(운영자가 봐야 배송) |
| 일기, 개인 메모 | 게시판, 댓글(남이 읽어야 함) |
| 건강, 식단 기록 | 모든 회원의 값을 합치는 통계(전체 지출 총액 등) |
| 상담사나 강사가 각자 관리하는 고객 메모 | 팀이 함께 보는 문서 |
| 개인 장부 서비스 | 운영자가 대신 고쳐 줘야 하는 데이터 |

예를 들어 가계부나 일기 앱은 휴대폰에만 저장하는 앱과 달리 여러 기기에서 쓸 수 있고, 일반 클라우드 서비스와 달리 운영자도 내용을 볼 수 없습니다. 가입을 받는 서비스로 만들 수 있고, 남의 서버가 불안하면 직접 설치해서 쓰면 됩니다.

### 일반 DB와 다른 점

| 항목 | 일반 DB | 암호 DB |
| --- | --- | --- |
| 저장 | 평문 | 사용자마다 다른 열쇠로 잠금(AES-256-GCM) |
| 요청 | API 키 | API 키 + 로그인한 사용자의 접속 열쇠 |
| 보이는 데이터 | 전체 | 그 사용자의 행만 |
| 관리 화면 | 데이터 조회, SQL 실행 | 구조, 키, 사용자 수와 삭제 |
| MCP | API 키, OAuth | MCP용 키 |
| `/batch` | 됨 | 됨 |
| `/migrate`, API 문서 | 됨 | 없음 |
| SQL로 구조 바꾸기(`CREATE`, `ALTER`, `DROP`) | 됨 | 안 됨. 관리 화면이나 [구조 API](#코드로-테이블-만들기) |
| 테이블과 열 | 추가, 삭제, 이름 변경 | 테이블 추가와 삭제, 열 추가. 열 삭제, 열 타입 변경, 이름 변경은 없음 |
| 뷰, 인덱스, 트리거 | 됨 | 없음(`UNIQUE`는 됨) |
| 종류 바꾸기 | 암호 DB로 바꿀 수 없음 | 일반 DB로 바꿀 수 없음 |
| 속도 | 행이 많아도 인덱스로 빠름 | 요청마다 그 사용자의 행을 풀어, 행이 많을수록 느려짐(사용자당 10만 행까지 권장) |

### 암호 DB의 규칙

- 모든 테이블에 `id`(UUIDv7)와 `user_id`가 있고, 넣지 않으면 자동으로 채워집니다. 두 열은 잠그지 않습니다.
- 아이디는 영문, 숫자, `_ - . @ +`로 4자 이상이며 대소문자를 구분하지 않습니다. 비밀번호는 글자와 숫자를 섞어 8자 이상입니다.
- `UNIQUE`는 사용자마다 따로 적용됩니다. 두 사용자는 같은 값을 넣을 수 있습니다.
- 데이터베이스를 만들 때의 **마스터 계정**은 지울 수 없고 아이디를 바꿀 수 없습니다.
- 조회 결과는 10,000행까지입니다.

### 키 구분

| 키 | 용도 |
| --- | --- |
| **MCP용 키**(`dbxk_`) | Claude에 연결할 때 사용합니다. |
| **API 키**(`dbx_ro_`, `dbx_rw_`) | 회원가입을 받는 서비스를 만들 때 사용합니다. |

### 왜 이렇게 되나요

**키가 왜 두 개인가요?**
API 키는 "이 데이터베이스에 접속할 자격"이고, 로그인하면 받는 접속 열쇠는 "누구의 데이터를 열지"입니다. 서비스의 서버는 둘을 함께 보냅니다. API 키만으로는 아무 데이터도 열 수 없습니다. MCP용 키는 Claude처럼 로그인 화면이 없는 곳에서 한 사람의 데이터를 열도록 둘을 합친 키라, MCP 연결에서만 씁니다.

**관리자인데 왜 내용을 못 보나요?**
값은 각 사용자의 비밀번호로 여는 열쇠로 잠겨 있고, 서버에는 그 열쇠를 그대로 두지 않습니다.

**종류를 왜 못 바꾸나요?**
일반 DB에 있던 값은 이미 평문으로 디스크와 백업에 남았을 수 있어, 나중에 잠가도 비밀이 되지 않습니다. 반대로 바꾸려면 모든 사용자의 비밀번호가 필요합니다.

**비밀번호를 잊으면요?**
복구 키로 새로 정합니다. 비밀번호와 복구 키를 모두 잃으면 관리자도 새로 정해 줄 수 없습니다. 남아 있는 MCP용 키가 있으면 그 키로 읽을 수만 있습니다.

**열 타입은 왜 못 바꾸나요?**
타입을 바꾸려면 저장된 값을 풀어 다시 써야 하는데, 관리자에게는 여는 열쇠가 없습니다.

**마스터 아이디는 왜 못 바꾸나요?**
관리 화면의 MCP용 키 관리와 마스터 비밀번호 변경이 이 계정을 기준으로 해서 고정해 둡니다.

### 만들기

1. "새 데이터베이스"에서 종류를 **암호 DB**로 고르고, dibiBox 비밀번호를 입력합니다. 마스터 아이디는 dibiBox 계정 이름, 비밀번호는 지금의 dibiBox 비밀번호가 됩니다. "다른 마스터 계정 사용"을 고르면 따로 정합니다. 나중에 dibiBox 비밀번호를 바꿔도 암호 DB의 비밀번호는 바뀌지 않습니다. 이 계정이 **마스터 계정**이며 관리 화면에서도 탈퇴로도 지울 수 없고, 데이터베이스를 삭제할 때 함께 지워집니다. 사용자 수에는 넣지 않습니다. 마스터 계정도 다른 사용자의 데이터는 볼 수 없습니다.
2. **복구 키**를 옮겨 적습니다. 한 번만 보여 줍니다.
3. "테이블" 탭에서 테이블과 열을 만듭니다. 모든 테이블에는 `id`(UUIDv7)와 `user_id`가 자동으로 들어갑니다. 열 타입은 `TEXT`, `INTEGER`, `REAL`, `BLOB`입니다.

**비밀번호와 복구 키를 모두 잃으면 그 사용자의 데이터는 누구도 열 수 없습니다.** 관리자도 비밀번호를 대신 바꿔 줄 수 없습니다. 마스터 계정의 비밀번호는 "백업과 삭제" 탭에서 마스터 아이디와 복구 키로 새로 정합니다. 탈퇴 요청이나 이렇게 열 수 없게 된 사용자는 관리 화면의 "백업과 삭제" 탭에서 아이디로 찾아 가입한 때와 데이터 행 수를 확인한 뒤 데이터와 함께 지웁니다. 아이디는 잠겨 저장되므로 사용자 목록은 없고, 상세 화면에 사용자 수만 보입니다.

### 코드로 테이블 만들기

서비스 저장소에 원하는 구조를 적어 두고 서버가 켜질 때 보냅니다. **없는 테이블과 열만 만들며** 삭제와 이름 변경은 하지 않습니다. "테이블" 탭에서 **API로 구조 추가 허용**을 켜야 하고(기본은 꺼짐), 읽기 및 쓰기 API 키로 부릅니다. 로그인은 필요 없습니다.

```ts
await db.applyStructure({
  folders: { columns: { name: 'TEXT NOT NULL' } },
  entries: {
    columns: { title: 'TEXT NOT NULL', memo: "TEXT NOT NULL DEFAULT ''" },
    links: { folder_id: 'folders' }
  }
});
```

| 요청 | 본문 | 설명 |
| --- | --- | --- |
| `GET /structure` | 없음 | 지금 구조 `tables`와 API로 적용한 기록 `history` |
| `POST /structure` | `{tables, dryRun?}` | `{applied, changes, skipped}`. `dryRun`이면 바꾸지 않고 확인만 합니다 |

- 열 정의는 `TEXT`, `INTEGER`, `REAL`, `BLOB` 뒤에 `NOT NULL`, `UNIQUE`, `DEFAULT 상수`만 이 순서로 씁니다. 다른 테이블을 가리키는 열은 `links`에 적습니다.
- 있는 테이블에는 `UNIQUE` 열을 더할 수 없고, `NOT NULL` 열에는 `DEFAULT`가 필요합니다.
- 같은 구조를 다시 보내도 됩니다. 덜 적은 구조를 보내면 남는 것은 그대로 둡니다.
- 같은 이름의 정의가 다르면 `STRUCTURE_CONFLICT`로 전체를 거절합니다.
- 관리 화면에서 지웠거나 이름을 바꾼 것은 다시 만들지 않고 `skipped`에 알립니다.
- 테이블은 100개, 테이블당 열은 100개까지입니다.
- 적용하기 직전의 데이터베이스를 `.before-migrate` 파일로 한 벌 남깁니다.

### 내 서비스에서 쓰기

서비스의 서버가 API 키(`dbx_rw_`)를 갖고, 사용자가 입력한 아이디와 비밀번호를 dibiBox에 전달합니다. 로그인하면 받는 접속 열쇠(`dbxs_`)를 이후 요청의 `x-dibibox-user` 헤더에 담아 `/query`, `/exec`, `/batch`를 부릅니다. `/batch`는 500개까지의 문장을 한 묶음으로 실행하며 하나라도 실패하면 전부 되돌립니다. `results`에는 문장 순서대로 `columns`, `rows`, `changes`가 옵니다.

| 요청 | 본문 | 설명 |
| --- | --- | --- |
| `POST /auth/signup` | `{login, password}` | 가입. `{userId, recoveryKey}` |
| `POST /auth/login` | `{login, password}` | 로그인. `{token, expiresAt}` |
| `POST /auth/recover` | `{login, recoveryKey, newPassword}` | 비밀번호 새로 정하기. 새 복구 키를 받고 모든 로그인이 끊깁니다 |
| `GET /auth/me` | 없음 | 로그인 확인. `{userId, expiresAt}` |
| `POST /auth/logout` | 없음 | 접속 열쇠 폐기 |
| `POST /auth/password` | `{password, newPassword}` | 현재 비밀번호로 바꾸기. 지금 로그인만 남고 복구 키와 MCP용 키는 그대로입니다 |
| `POST /auth/login-id` | `{password, login}` | 아이디 바꾸기. 데이터와 키는 그대로입니다. 마스터 계정은 `MASTER_ACCOUNT`로 거절합니다 |
| `POST /auth/recovery-key` | `{password}` | 복구 키 재발급 |
| `POST /auth/withdraw` | `{password}` | 사용자와 데이터 삭제. 되돌릴 수 없습니다. 마스터 계정은 `MASTER_ACCOUNT`로 거절합니다 |
| `GET /auth/keys` | 없음 | 내 MCP용 키 목록 |
| `POST /auth/keys` | `{password, label?, write?, days?}` | MCP용 키 발급. 한 번만 보여 줍니다 |
| `DELETE /auth/keys/:id` | 없음 | MCP용 키 폐기 |

- 주소는 모두 `/api/{계정}/{데이터베이스}` 아래입니다. `signup`, `login`, `recover`를 뺀 요청에는 `x-dibibox-user` 헤더가 필요합니다.
- 아이디는 영문, 숫자, `_ - . @ +`로 4자 이상이며 대소문자는 구분하지 않아, 이메일을 아이디로 쓸 수 있습니다. 이메일의 주인인지는 서비스가 확인합니다. 아이디는 되돌릴 수 없는 해시로 저장하지만, 서버를 운영하는 사람은 특정 이메일이 가입했는지 확인할 수 있습니다. 비밀번호는 글자와 숫자를 섞어 8자 이상입니다.
- 접속 열쇠는 14일 동안 쓰며, 쓰는 동안 계속 늘어납니다.
- 접속 열쇠가 만료됐거나 틀리면 `SESSION_EXPIRED`(다시 로그인), 비밀번호나 복구 키가 틀리면 `AUTH_FAILED`입니다. 둘 다 401입니다.
- 로그인, 복구, 비밀번호 확인은 5번 실패하면 10분 동안 막습니다.
- 가입은 API 키가 있어야 합니다. 누가 가입할 수 있는지는 서비스의 서버에서 정합니다.
- TypeScript는 [클라이언트](client/README.md#암호-db)를 씁니다.

### 파일을 사용자마다 잠그려면

암호 DB는 파일을 보관하지 않습니다. 서비스에서 파일마다 무작위 열쇠를 만들어 파일을 암호화한 뒤 일반 [파일 저장소](#파일-저장소)에 올리고, 그 열쇠와 원래 파일 이름을 암호 DB에 저장합니다. 받을 때는 암호 DB에서 열쇠를 읽어 풉니다. 암호화와 복호화는 [`client/files.ts`](client/README.md#첨부-파일-암호화)를 복사해 쓸 수 있습니다.

### MCP 연결

AI 도구는 **MCP용 키**(`dbxk_`)로 연결합니다. 서비스의 사용자는 서비스가 `POST /auth/keys`로 발급해 주고, 관리 화면의 "MCP 연결" 탭에 있는 MCP용 키는 마스터 계정의 아이디와 비밀번호를 확인한 뒤 마스터 계정의 키만 발급, 재발급, 폐기합니다. 마스터의 키는 마스터의 열쇠로 잠가 저장해 마스터 아이디와 비밀번호를 다시 확인하면 볼 수 있습니다. 회원의 키는 원문을 저장하지 않아 발급할 때 한 번만 보입니다. MCP용 키는 MCP 연결에서만 쓰며 HTTP API는 받지 않습니다. 연결하면 그 사용자의 데이터만 읽고 씁니다. 읽기 및 쓰기 키에는 `execute`와 `batch` 도구가 보입니다. 읽기 전용으로 만들거나 만료일을 정할 수 있습니다.

```bash
claude mcp add --transport http mydb https://db.example.com/api/me/mydb/mcp --header "Authorization: Bearer $DIBIBOX_KEY"
```

조회한 내용은 연결한 AI 서비스로 전달됩니다.

### 지켜 주는 범위

- **지켜 줌:** 데이터베이스 파일과 백업이 새거나, 관리자가 파일을 열어도 잠긴 값은 읽을 수 없습니다. SQL은 그 사용자의 행만 담은 메모리 DB에서 실행해 남의 행에는 닿지 않습니다.
- **잠그지 않음:** 테이블과 열의 이름, 행의 `id`와 `user_id`, 테이블별 행 수, 값의 대략적인 길이.
- **지켜 주지 않음:** 서버의 프로그램을 고칠 수 있는 사람이 요청에 담긴 비밀번호나 열쇠를 가로채는 것. HTTPS를 반드시 씁니다.
- dibiBox는 암호 DB의 요청 내용을 로그에 남기지 않으며, 예상 못 한 오류의 내용도 출력하지 않습니다. 리버스 프록시가 헤더나 본문을 기록하지 않게 설정하세요.

### 성능

요청마다 필요한 행을 풀기 때문에 행이 많을수록 느려집니다. **사용자 한 명당 10만 행까지**를 권장합니다. 30초나 메모리 512MB를 넘는 요청은 중단하며, 중단된 쓰기는 남지 않습니다. 동시에 3개까지 실행하고, 데이터베이스 하나는 2개까지입니다. 쓰기는 데이터베이스마다 한 번에 하나입니다.

## 다른 백엔드에서 쓰기

HTTP API라 어떤 언어에서든 부를 수 있습니다. TypeScript는 [client](client/README.md)의 클라이언트와 Drizzle, Prisma 연결을 복사해 씁니다.

`/exec`, `/batch`는 `{changes, lastInsertId}`를 돌려주며, `RETURNING`처럼 행이 있는 문장은 `columns`, `rows`가 함께 옵니다. 2^53을 넘는 정수는 정확한 값을 지키려고 문자열로 돌려주며, 넘길 때도 문자열로 넘깁니다.

## 마이그레이션

`POST /api/{계정}/{데이터베이스}/migrate`에 `{sql}`로 여러 문장이 든 글을 보냅니다. 읽기 및 쓰기 키가 필요합니다. drizzle-kit이나 Prisma가 만든 파일을 그대로 보낼 수 있고, TypeScript에서는 [client.migrate](client/README.md#마이그레이션)를 씁니다.

- MCP에서는 `migrate` 도구를 씁니다(읽기 및 쓰기 연결만). 데이터만 바꾸는 여러 문장은 `batch` 도구나 `POST /batch`로 보내며, 하나라도 실패하면 전부 되돌립니다. `dryRun: true`를 넣으면 사본에서 시험만 하고 데이터베이스는 바꾸지 않습니다.
- 응답은 `{statements, changes}`입니다. `changes`의 `created`, `altered`, `dropped`에 생기고, 정의가 바뀌고, 없어진 테이블·인덱스·뷰·트리거가 담깁니다. 이름을 바꾸면 없어진 것과 생긴 것으로 나옵니다. 데이터 변화는 담지 않습니다.
- 한 묶음으로 실행합니다. 실패하거나 외래 키 참조가 새로 깨지면 전부 되돌립니다. 문장은 500개까지, 실행 시간은 60초까지입니다.
- 실행하는 동안 그 데이터베이스의 다른 요청은 기다립니다.
- 적용한 파일을 기록하지 않으니 같은 파일을 두 번 보내지 마세요.
- 성공하면 직전 상태를 데이터베이스마다 하나(`.before-migrate` 파일) 남깁니다. "백업과 삭제" 탭에서 되돌립니다. 전체 백업에는 담지 않습니다.

## 데이터와 백업

- `data/system.db`: 계정, DB 목록, API 키(해시와 다시 보기용 암호화 사본), 로그인 세션, OAuth 연결, 패스키 공개키, 저장소 연결
- `data/secret.key`: 저장소 관리 토큰, dibiBox 저장소 비밀키, API 키 사본을 암호화하는 키. 없어지면 Garage를 다시 연결하고 dibiBox 저장소 키를 새로 만들어야 하며, API 키는 동작하지만 다시 볼 수 없습니다. 데이터 폴더나 전체 백업이 새면 키도 읽힐 수 있으니 안전하게 보관합니다
- `data/_files`: dibiBox 저장소의 파일 (암호화하지 않습니다). 파일 이름과 목록은 `system.db`에 있어 둘을 함께 백업해야 합니다
- `data/{계정명}/{디비이름}.db`: DB 파일 (일반 DB는 암호화하지 않습니다. 암호 DB는 값이 잠겨 있습니다)

DB 하나는 관리 화면의 데이터베이스 상세에서 받고 되돌립니다.

### 전체 백업

**설정** 메뉴의 "백업" 탭에서 위의 것을 압축 파일 하나(`data/backups/dibibox-날짜-시각.tar.gz`)로 백업하고, 내려받고, 올리고, 복구합니다. Garage의 파일은 담지 않습니다.

- 같은 디스크의 백업은 디스크 고장을 막지 못합니다. 내려받아 따로 보관하세요. 백업 파일에는 모든 데이터와 암호화 키가 들어 있어, 내려받을 때와 복구할 때는 비밀번호를 다시 확인합니다.
- 복구하면 서버 전체가 백업할 때로 돌아갑니다. 그 뒤에 폐기한 API 키가 다시 살아나고 비밀번호도 예전 것이 됩니다. 모두 로그아웃되며, 직전 상태는 `before-restore` 백업으로 남습니다.
- 다른 서버로 옮길 때는 새 서버에서 계정을 하나 만든 뒤 백업을 올려 복구합니다. 도메인이 바뀌면 패스키를 다시 등록해야 합니다.
- 서버에 `tar`가 있어야 합니다. 화면으로 올릴 수 있는 크기는 `BODY_SIZE_LIMIT`(기본 512M)까지이며, 더 크면 `data/backups`에 직접 복사합니다.
- 백업할 파일을 모으는 동안에는 서버가 잠깐 다른 요청을 처리하지 않습니다. 데이터베이스가 크면 그만큼 길어집니다.
- 암호 DB의 로그인 상태는 백업에 담지 않아, 복구한 뒤에는 다시 로그인합니다. MCP용 키는 백업할 때의 것이 되살아납니다. 비밀번호와 복구 키도 백업할 때의 것입니다.
- 자동 백업은 없습니다.

## 파일 저장소

관리 화면의 **파일 저장소**에서 버킷, S3 키, 용량 제한을 관리합니다. 버킷은 **dibiBox**(기본)에 만들고, Garage를 연결하면 **Garage**에도 만들 수 있습니다.

### dibiBox 저장소

파일을 dibiBox 서버의 `data/_files`에 저장하고, dibiBox 주소 그대로 S3 API를 엽니다. 버킷 화면에서 키를 만들면 앱에 넣을 설정값이 나옵니다.

```ts
const s3 = new Bun.S3Client({
	endpoint: process.env.S3_ENDPOINT,
	region: process.env.S3_REGION,
	bucket: process.env.S3_BUCKET,
	accessKeyId: process.env.S3_ACCESS_KEY_ID,
	secretAccessKey: process.env.S3_SECRET_ACCESS_KEY
});
await s3.write('images/logo.png', file);
const url = s3.presign('images/logo.png', { expiresIn: 3600 });
```

- 경로 방식(`주소/버킷/이름`)만 받습니다. 도구에 따라 path style 설정을 켭니다.
- 지원: 올리기, 받기(범위 지정), 삭제, 목록, 나눠 올리기, 같은 버킷 안의 복사, 기한이 있는 주소(presigned URL, 최대 7일). `rclone`, `mc`, Bun의 `S3Client`로 확인했습니다.
- 지원하지 않음: ACL, 버전 관리, 태그, 버킷 정책.
- 받은 파일은 `Content-Security-Policy: sandbox`를 붙여 내보냅니다. 올린 HTML이 dibiBox 화면을 건드리지 못하게 하려는 것입니다.
- 파일 하나는 `DIBIBOX_MAX_UPLOAD_MB`(기본 50MB)까지입니다. 나눠 올려도 합친 크기에 적용합니다. 리버스 프록시를 쓰면 프록시의 업로드 크기 제한도 확인하세요.
- 버킷 화면의 파일 목록은 이름 순서로 한 쪽에 25개씩 보입니다.
- 버킷 화면에 파일을 끌어다 놓거나 골라 여러 개를 올립니다. 폴더를 적으면 `폴더/파일이름`으로 저장합니다.
- 올린 파일은 디스크에는 다른 이름으로 저장하지만, 목록과 다운로드에는 올릴 때의 이름을 씁니다.
- 공개 버킷에 화면으로 올리는 사진(JPEG, PNG, HEIC, AVIF)과 동영상(MP4, MOV)은 촬영 위치(GPS)를 지웁니다. 다른 형식, 동영상 화면과 함께 시간별로 기록한 위치(액션캠, 드론), S3 앱으로 올리는 파일, 공개로 바꾸기 전에 올린 파일은 그대로입니다.
- 버킷 화면에서 파일을 올리고, 열고, 지우고, 공개 버킷은 외부 접속을 확인할 수 있습니다. Garage 버킷도 같은 화면에서 파일을 올리고, 열고, 지웁니다. dibiBox 서버가 S3 주소로 접속하며, 이때 쓸 `dibibox-files` 키를 Garage에 하나 만듭니다. 이 키는 암호화해 저장하고 저장소 연결을 끊으면 삭제합니다. **점검하기**로 올리기·받기·삭제를 한 번에 확인할 수도 있습니다.
- 버킷 이름은 계정마다 하나여야 하고(키를 보고 계정을 구분합니다), `api`, `databases`, `storage`처럼 화면 주소와 겹치는 이름은 쓸 수 없습니다.
- 끝내지 않은 나눠 올리기는 7일이 지나면, 같은 버킷에서 다음 나눠 올리기를 시작할 때 지웁니다.

#### 공개 읽기

블로그나 홈페이지의 이미지처럼 누구나 봐야 하는 파일은 버킷 화면에서 **공개 읽기**를 켭니다. 기본은 꺼짐입니다.

```html
<img src="https://db.example.com/계정명/blog-images/posts/cover.png" alt="" />
```

- 공개 주소는 `주소/계정명/버킷/파일`입니다. S3 접속 주소(`S3_ENDPOINT`)에는 계정명을 붙이지 않습니다.
- 주소를 아는 사람은 누구나 받을 수 있습니다. 올리기, 지우기, 목록 보기는 켜도 키가 필요합니다.
- 파일 이름에 공백이나 한글이 있으면 주소를 URL 인코딩합니다.
- 올릴 때 `Cache-Control`을 정하지 않으면 `public, max-age=3600`을 붙입니다. 파일을 바꾸거나 지우거나 공개를 꺼도 브라우저나 CDN에 사본이 남을 수 있습니다. 앞에 CDN(Cloudflare 등)을 둔다면 올릴 때 `public, max-age=3600, s-maxage=86400`처럼 `s-maxage`로 CDN에 남는 시간을 정합니다. CDN의 설정이 이 값을 무시하면 그 설정을 따릅니다.
- 트래픽 제한은 없습니다. dibiBox 서버의 대역폭을 씁니다.

### Garage

[Garage](https://garagehq.deuxfleurs.fr) v2를 연결하면 관리 화면의 **파일 저장소**에서 버킷, S3 키, 용량 제한을 관리합니다. 파일은 Garage에 저장하며 dibiBox를 거치지 않습니다. 앱은 화면에서 만든 키로 Garage의 S3 API를 직접 씁니다.

연결할 때 S3 주소, 리전, 관리 API 주소, 관리 토큰을 입력합니다. 토큰은 필요한 권한만 주어 만듭니다.

```bash
garage admin-token create --scope ListBuckets,GetBucketInfo,CreateBucket,UpdateBucket,DeleteBucket,GetKeyInfo,CreateKey,DeleteKey,AllowBucketKey,DenyBucketKey dibibox
```

- 관리 API는 dibiBox 서버에서만 닿게 하고 인터넷에 열지 않습니다.
- dibiBox가 만든 키만 지웁니다. Garage에서 따로 만든 키는 그 버킷의 권한만 해제합니다.
- 버킷은 비어 있어야 지울 수 있습니다. 연결을 끊어도 Garage의 버킷, 파일, 키는 남고, 파일 관리용 `dibibox-files` 키만 삭제합니다.
- 데이터베이스 백업에 파일은 들어가지 않습니다.

## API

문서는 `/api/docs`, 에이전트 안내는 [SKILL.md](SKILL.md)에 있습니다.

MCP로 연결하면 이 안내가 함께 전달됩니다(연결할 때 핵심 안내, `read_guide` 도구와 `dibibox://guide` 리소스로 전체 안내). 데이터베이스 상세의 API 키 탭에서는 주소가 채워진 스킬 파일을 받을 수 있습니다.

## 데이터베이스별 API 문서

데이터베이스 상세의 "API 문서" 버튼을 누르면 그 데이터베이스의 테이블과 열, 테이블별 SQL 예시가 담긴 문서가 열립니다. 로그인해야 볼 수 있고, 구조를 바꾼 뒤 다시 열면 반영됩니다. 개발 도구에는 API 키를 헤더에 넣어 `GET /api/{계정}/{디비}/openapi.json`(OpenAPI 3)을 읽게 합니다.

## 비밀번호 변경

**설정** 메뉴의 "보안" 탭에서 지금 비밀번호를 확인하고 바꿉니다. 다른 기기와 브라우저의 로그인은 끝납니다. API 키, S3 키, 패스키, OAuth로 연결한 앱은 그대로이므로, 비밀번호가 새어 나갔다면 이것들도 확인해 폐기하세요.

## 패스키 로그인

관리 화면의 **설정** 메뉴 "보안" 탭에서 패스키를 등록하면 지문, 얼굴, 기기 PIN으로 로그인할 수 있습니다. 비밀번호 로그인은 그대로 남습니다.

- **HTTPS 도메인이나 `localhost`에서만** 됩니다. `127.0.0.1` 같은 IP 주소에서는 쓸 수 없습니다. 내 컴퓨터에서 쓰려면 `ORIGIN=http://localhost:30100`으로 지정하고 그 주소로 접속합니다.
- 패스키는 도메인에 묶입니다. 도메인을 바꾸면 다시 등록해야 합니다.

## 앱처럼 설치하기

HTTPS 도메인이나 `localhost`로 열면 브라우저에서 관리 화면을 설치할 수 있습니다. Chrome과 Edge는 주소창의 설치 단추, iPhone과 iPad는 Safari의 "공유 → 홈 화면에 추가", Mac의 Safari는 "파일 → Dock에 추가"를 씁니다. 오프라인에서는 동작하지 않으며, 화면이나 데이터를 기기에 저장해 두지 않습니다.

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

## MCP 인증

MCP 주소는 `/api/계정명/디비이름/mcp`이고, 일반 DB는 두 가지로 인증합니다. [암호 DB](#mcp-연결)는 MCP용 키로만 연결합니다.

- **API 키:** `Authorization: Bearer 키` 헤더를 넣습니다.
- **OAuth:** 헤더 없이 주소만 등록하면 브라우저에서 로그인하고 권한(읽기, 읽기 및 쓰기)을 골라 허용합니다. 연결한 앱은 DB 상세의 API 키 탭에서 끊습니다.

OAuth 주소는 `ORIGIN`을 기준으로 만듭니다. 다른 기기나 웹 서비스에서 연결하려면 `ORIGIN`을 밖에서 접속하는 HTTPS 주소로 지정하세요.

## 알아 둘 점

- SQL은 별도 프로세스 4개가 나눠 실행합니다. 데이터베이스 하나는 한 번에 3개까지만 써서, 오래 걸리는 쿼리가 있어도 다른 데이터베이스는 계속 처리합니다. 쓰기는 SQLite의 규칙대로 데이터베이스마다 한 번에 하나씩 반영됩니다.
- 실행이 10초를 넘는 SQL은 중단합니다(`DIBIBOX_QUERY_TIMEOUT_MS`로 바꿉니다). 기다리는 요청이 1,000개를 넘으면 503으로 거절합니다.
- 로그인은 접속 주소마다 5번 실패하면 10분 동안 막습니다. 리버스 프록시를 쓰면 [HTTPS 붙이기](#4-https-붙이기)의 `ADDRESS_HEADER` 설정을 꼭 하세요.

## 지원

개인 프로젝트라 버그 제보와 수정 요청은 받지 않습니다. MIT 라이선스이니 자유롭게 가져다 고쳐 쓰세요. 다시 배포할 때는 저작권 표시와 [LICENSE](LICENSE) 전문을 함께 남겨 주세요.

## 라이선스

MIT 라이선스입니다. 상업적 이용을 포함해 자유롭게 쓰고, 고치고, 다시 배포할 수 있습니다. 배포할 때는 저작권 표시(Copyright (c) 2026 Baristacus)와 라이선스 전문을 함께 남겨야 합니다. 보증은 없습니다. 정확한 조건은 [LICENSE](LICENSE)의 영어 원문을 따릅니다.

글꼴 SUIT는 SIL Open Font License를 따릅니다(`src/lib/assets/fonts/SUIT-LICENSE.txt`).
