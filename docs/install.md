[← README](../README.md)

# 설치와 설정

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

[.env.example](../.env.example)을 `.env`로 복사해 쓰거나, 셸이나 서비스 설정에서 지정합니다. `.env`는 개발 서버(`bun run dev`)에도 적용됩니다.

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
