[← README](../README.md)

# 파일 저장소

관리 화면의 **파일 저장소**에서 버킷, S3 키, 용량 제한을 관리합니다. 버킷은 **dibiBox**(기본)에 만들고, Garage를 연결하면 **Garage**에도 만들 수 있습니다.

## dibiBox 저장소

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

### 공개 읽기

블로그나 홈페이지의 이미지처럼 누구나 봐야 하는 파일은 버킷 화면에서 **공개 읽기**를 켭니다. 기본은 꺼짐입니다.

```html
<img src="https://db.example.com/계정명/blog-images/posts/cover.png" alt="" />
```

- 공개 주소는 `주소/계정명/버킷/파일`입니다. S3 접속 주소(`S3_ENDPOINT`)에는 계정명을 붙이지 않습니다.
- 주소를 아는 사람은 누구나 받을 수 있습니다. 올리기, 지우기, 목록 보기는 켜도 키가 필요합니다.
- 파일 이름에 공백이나 한글이 있으면 주소를 URL 인코딩합니다.
- 올릴 때 `Cache-Control`을 정하지 않으면 `public, max-age=3600`을 붙입니다. 파일을 바꾸거나 지우거나 공개를 꺼도 브라우저나 CDN에 사본이 남을 수 있습니다. 앞에 CDN(Cloudflare 등)을 둔다면 올릴 때 `public, max-age=3600, s-maxage=86400`처럼 `s-maxage`로 CDN에 남는 시간을 정합니다. CDN의 설정이 이 값을 무시하면 그 설정을 따릅니다.
- 트래픽 제한은 없습니다. dibiBox 서버의 대역폭을 씁니다.

## Garage

[Garage](https://garagehq.deuxfleurs.fr) v2를 연결하면 관리 화면의 **파일 저장소**에서 버킷, S3 키, 용량 제한을 관리합니다. 파일은 Garage에 저장하며 dibiBox를 거치지 않습니다. 앱은 화면에서 만든 키로 Garage의 S3 API를 직접 씁니다.

연결할 때 S3 주소, 리전, 관리 API 주소, 관리 토큰을 입력합니다. 토큰은 필요한 권한만 주어 만듭니다.

```bash
garage admin-token create --scope ListBuckets,GetBucketInfo,CreateBucket,UpdateBucket,DeleteBucket,GetKeyInfo,CreateKey,DeleteKey,AllowBucketKey,DenyBucketKey dibibox
```

- 관리 API는 dibiBox 서버에서만 닿게 하고 인터넷에 열지 않습니다.
- dibiBox가 만든 키만 지웁니다. Garage에서 따로 만든 키는 그 버킷의 권한만 해제합니다.
- 버킷은 비어 있어야 지울 수 있습니다. 연결을 끊어도 Garage의 버킷, 파일, 키는 남고, 파일 관리용 `dibibox-files` 키만 삭제합니다.
- 데이터베이스 백업에 파일은 들어가지 않습니다.
