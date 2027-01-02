<script lang="ts">
	import { Copy } from '@lucide/svelte';
	import { page } from '$app/state';
	import { copyText } from '#lib/clipboard.js';
	import PageBody from '#lib/components/common/page-body.svelte';
	import PageHeader from '#lib/components/common/page-header.svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import { formatSize } from '#lib/format.js';

	import Intro from './intro.svelte';

	let { data } = $props();

	// 예시는 지금 접속한 주소와 계정, 첫 데이터베이스 이름으로 채워 그대로 복사해 쓰게 한다.
	const origin = $derived(page.url.origin);
	const account = $derived(data.account?.name ?? '계정명');
	const database = $derived(data.databaseNames[0] ?? 'blog');
	const api = $derived(`${origin}/api/${account}/${database}`);

	const sections = [
		['intro', '소개'],
		['start', '처음 시작하기'],
		['app', '앱에서 연결하기'],
		['ai', 'AI 도구 연결하기'],
		['vault', '암호 DB'],
		['storage', '파일 저장소'],
		['safety', '백업과 보안'],
		['trouble', '자주 겪는 문제']
	] as const;

	const card = 'flex scroll-mt-4 flex-col gap-3 rounded-2xl border bg-card p-5 shadow-xs';
	const title = 'text-base font-bold';
	const sub = 'mt-2 font-bold';
	const list = 'flex list-disc flex-col gap-1 pl-5';
	const steps = 'flex list-decimal flex-col gap-1 pl-5';
</script>

{#snippet code(text: string, what: string)}
	<div class="flex items-start gap-2 rounded-lg bg-muted py-2 pr-2 pl-3">
		<pre class="min-w-0 flex-1 overflow-x-auto py-1 text-xs"><code>{text}</code></pre>
		<Button size="icon-sm" variant="ghost" aria-label="{what} 복사" onclick={() => copyText(text, what)}><Copy /></Button>
	</div>
{/snippet}

<PageHeader title="사용 설명서" description="데이터베이스와 파일 저장소를 쓰는 방법" />

<PageBody>
	<div class="flex shrink-0 flex-col items-start gap-4 lg:flex-row">
		<nav aria-label="목차" class="w-full shrink-0 rounded-2xl border bg-card p-3 shadow-xs lg:sticky lg:top-0 lg:w-48">
			<ol class="flex flex-wrap gap-1 lg:flex-col">
				{#each sections as [id, label] (id)}
					<li><a href="#{id}" class="block rounded-lg px-3 py-1.5 hover:bg-muted">{label}</a></li>
				{/each}
			</ol>
		</nav>

		<div class="flex w-full min-w-0 flex-col gap-4 leading-relaxed">
			<Intro class={card} {title} {sub} {list} />

			<section id="start" class={card}>
				<h2 class={title}>처음 시작하기</h2>
				<p>dibiBox는 프로젝트마다 SQLite 데이터베이스를 하나씩 두고, 데이터베이스마다 키를 발급해 접속합니다.</p>
				<ol class={steps}>
					<li>왼쪽 메뉴 "데이터베이스" 옆의 <strong>+</strong>를 눌러 데이터베이스를 만듭니다. 이름은 영문 소문자, 숫자, 하이픈입니다.</li>
					<li>데이터베이스의 <strong>테이블</strong> 탭에서 "새 테이블"을 누르거나, <strong>SQL 실행</strong> 탭에서 만듭니다.</li>
					<li><strong>API 키</strong> 탭에서 "키 발급"을 누릅니다. 발급한 키는 목록에서 <strong>비밀번호를 확인하고</strong> 다시 보거나 복사할 수 있습니다.</li>
					<li>키를 앱의 환경 변수에 넣고 요청을 보냅니다.</li>
				</ol>
				<h3 class={sub}>SQL로 테이블 만들기</h3>
				{@render code('CREATE TABLE posts (\n  id INTEGER PRIMARY KEY,\n  title TEXT NOT NULL,\n  created_at TEXT DEFAULT CURRENT_TIMESTAMP\n)', 'SQL')}
				<h3 class={sub}>테이블 고치기</h3>
				<p>
					테이블의 <strong>구조</strong> 화면에서 열을 더하거나, 이름을 바꾸거나, 지웁니다. 실행하기 전에 SQL을 보여 주고, 지울 때는 이름을
					따라 적어야 합니다. 열의 타입과 제약은 바꿀 수 없으며, 행은 SQL 실행 탭에서 고칩니다. <strong>구조 SQL</strong>을 누르면 데이터 없이 구조만 담은 SQL 파일을 내려받습니다.
				</p>
				<h3 class={sub}>첫 요청</h3>
				<p>터미널에서 <code>DIBIBOX_KEY</code>에 키를 넣고 실행합니다.</p>
				{@render code(`curl ${api}/query \\\n  -H "Authorization: Bearer $DIBIBOX_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{"sql": "SELECT * FROM posts LIMIT 10"}'`, '요청 명령')}
			</section>

			<section id="app" class={card}>
				<h2 class={title}>앱에서 연결하기</h2>
				<p><strong>API 키는 서버 코드에서만 씁니다.</strong> 브라우저에 넣으면 누구나 데이터를 읽고 바꿀 수 있습니다.</p>
				<h3 class={sub}>HTTP API</h3>
				<p>주소는 <code class="break-all">{api}</code>이고, <code>Authorization: Bearer 키</code> 헤더를 보냅니다.</p>
				<ul class={list}>
					<li><code>POST /query</code>: 읽기. 어떤 키든 항상 읽기 전용입니다.</li>
					<li><code>POST /exec</code>: 쓰기. 읽기 및 쓰기 키가 필요합니다.</li>
					<li><code>POST /batch</code>: 여러 문장을 한 묶음으로 실행합니다. 하나라도 실패하면 전부 되돌립니다.</li>
					<li><code>GET /schema</code>: 테이블 구조를 읽습니다.</li>
				</ul>
				<p>값은 SQL에 이어 붙이지 말고 <code>params</code>로 넘깁니다.</p>
				{@render code('{ "sql": "INSERT INTO posts (title) VALUES ($title)", "params": { "title": "첫 글" } }', '요청 본문')}
				<p>
					데이터베이스 상세의 "API 문서" 버튼을 누르면 그 데이터베이스의 테이블과 예시 SQL이 담긴 문서가 열립니다.
				</p>
				<h3 class={sub}>TypeScript 클라이언트</h3>
				<p>dibiBox 저장소의 <code>client</code> 폴더에서 <code>dibibox.ts</code>를 내 프로젝트로 복사합니다.</p>
				{@render code(`import { createClient } from './dibibox.ts';\n\nconst db = createClient({ url: '${api}', key: process.env.DIBIBOX_KEY! });\n\nconst posts = await db.all('SELECT * FROM posts WHERE title = $title', { title: '첫 글' });\nawait db.exec('INSERT INTO posts (title) VALUES ($title)', { title: '둘째 글' });`, '코드')}
				<h3 class={sub}>Drizzle, Prisma</h3>
				<p><code>drizzle.ts</code> 또는 <code>prisma.ts</code>를 함께 복사합니다.</p>
				{@render code(`// Drizzle\nconst db = drizzleDibiBox(createClient({ url, key }), { schema });\n\n// Prisma (schema.prisma의 provider는 sqlite)\nconst prisma = new PrismaClient({ adapter: new PrismaDibiBox(createClient({ url, key })) });`, '코드')}
				<ul class={list}>
					<li>여러 요청을 한 트랜잭션으로 묶을 수 없습니다. 함께 성공해야 하는 쓰기는 <code>batch</code>를 씁니다.</li>
					<li>마이그레이션 명령은 접속하지 못합니다. 만든 SQL은 <code>POST /migrate</code>에 <code>{'{sql}'}</code>로 보내거나 <code>client.migrate</code>로 적용합니다. 실패하면 전부 되돌리고, 직전 상태는 데이터베이스의 "백업과 삭제" 탭에서 되돌립니다. 같은 파일은 한 번만 보냅니다.</li>
				</ul>
			</section>

			<section id="ai" class={card}>
				<h2 class={title}>AI 도구 연결하기 (MCP)</h2>
				<p>MCP 주소는 데이터베이스마다 하나입니다.</p>
				{@render code(`${api}/mcp`, 'MCP 주소')}
				<h3 class={sub}>OAuth 로그인</h3>
				<p>주소만 등록하면 브라우저에서 로그인하고 권한(읽기, 읽기 및 쓰기)을 골라 허용합니다. Claude Code에서는 다음처럼 추가한 뒤 <code>/mcp</code>에서 로그인합니다.</p>
				{@render code(`claude mcp add --transport http ${database} ${api}/mcp`, '연결 명령')}
				<h3 class={sub}>API 키</h3>
				{@render code(`claude mcp add --transport http ${database} ${api}/mcp --header "Authorization: Bearer $DIBIBOX_KEY"`, '연결 명령')}
				<ul class={list}>
					<li>연결한 앱은 데이터베이스의 API 키 탭에서 확인하고 끊습니다.</li>
					<li>같은 탭에서 이 데이터베이스용 <strong>스킬 문서</strong>를 받을 수 있습니다.</li>
					<li>읽기만 맡길 때는 읽기 권한으로 연결하세요. 그러면 데이터를 바꾸는 도구가 보이지 않습니다.</li>
					<li>읽기 및 쓰기로 연결하면 <code>batch</code> 도구로 여러 데이터 변경을 한 묶음으로 실행합니다. 하나라도 실패하면 전부 되돌립니다.</li>
					<li>읽기 및 쓰기로 연결하면 <code>migrate</code> 도구로 구조를 한 번에 바꿀 수 있습니다. 실패하면 전부 되돌리고, 적용하기 전에 사본에서 시험할 수도 있습니다.</li>
				</ul>
			</section>

			<section id="vault" class={card}>
				<h2 class={title}>암호 DB</h2>
				<p>
					값을 사용자마다 따로 잠가 저장하는 데이터베이스입니다. 남이(관리자 포함) 읽으면 안 되는 데이터를 둘 때 씁니다. 데이터베이스를
					만들 때 종류를 고르며, 나중에 바꿀 수 없습니다.
				</p>
				<h3 class={sub}>어디에 쓰면 좋은가요</h3>
				<p><strong>운영자나 다른 사람이 읽어야 하면 일반 DB, 본인만 읽으면 암호 DB</strong>입니다.</p>
				<ul class={list}>
					<li><strong>암호 DB가 맞는 곳</strong>: 가계부, 일기, 개인 메모, 건강 기록, 상담사나 강사가 각자 관리하는 고객 메모, 개인 장부 서비스</li>
					<li><strong>일반 DB가 맞는 곳</strong>: 쇼핑몰 주문, 게시판, 모든 회원의 값을 합치는 통계(전체 지출 총액 등), 팀이 함께 보는 문서, 운영자가 대신 고쳐 줘야 하는 데이터</li>
				</ul>
				<p>가계부나 일기 앱은 휴대폰에만 저장하는 앱과 달리 여러 기기에서 쓸 수 있고, 일반 클라우드 서비스와 달리 운영자도 내용을 볼 수 없습니다. 남의 서버가 불안하면 직접 설치해서 쓰면 됩니다.</p>
				<h3 class={sub}>일반 DB와 다른 점</h3>
				<ul class={list}>
					<li>관리 화면에 데이터 조회와 SQL 실행이 없습니다. 관리자도 값을 볼 수 없습니다.</li>
					<li>요청에는 API 키와 로그인한 사용자가 함께 필요하고, 그 사용자의 행만 보입니다.</li>
					<li>SQL의 <code>CREATE</code>, <code>ALTER</code>, <code>DROP</code>, <code>/migrate</code>, API 문서, OAuth 연결이 없습니다.</li>
					<li>구조는 테이블 추가와 삭제, 열 추가만 됩니다. 열 삭제, 열 타입 변경, 이름 변경, 뷰, 인덱스, 트리거는 없습니다(<code>UNIQUE</code>는 사용자마다 적용됩니다).</li>
					<li>만든 뒤에는 일반 DB로 바꿀 수 없고, 일반 DB를 암호 DB로 바꿀 수도 없습니다.</li>
					<li>요청마다 그 사용자의 행을 풀어 실행해, 행이 많을수록 느려집니다.</li>
				</ul>
				<h3 class={sub}>왜 이렇게 되나요</h3>
				{#each [
					['키가 왜 두 개인가요?', 'API 키는 이 데이터베이스에 접속할 자격이고, 로그인하면 받는 접속 열쇠는 누구의 데이터를 열지 정합니다. MCP용 키는 로그인 화면이 없는 Claude 같은 곳에서 한 사람의 데이터를 열도록 둘을 합친 키입니다.'],
					['관리자인데 왜 내용을 못 보나요?', '값은 각 사용자의 비밀번호로 여는 열쇠로 잠겨 있고, 서버에는 그 열쇠를 그대로 두지 않습니다.'],
					['종류를 왜 못 바꾸나요?', '일반 DB에 있던 값은 이미 평문으로 디스크와 백업에 남았을 수 있습니다. 반대로 바꾸려면 모든 사용자의 비밀번호가 필요합니다.'],
					['비밀번호를 잊으면요?', '복구 키로 새로 정합니다. 둘 다 잃으면 관리자도 새로 정해 줄 수 없습니다. 남아 있는 MCP용 키가 있으면 그 키로 읽을 수만 있습니다.'],
					['열 타입은 왜 못 바꾸나요?', '저장된 값을 풀어 다시 써야 하는데, 관리자에게는 여는 열쇠가 없습니다.'],
					['마스터 아이디는 왜 못 바꾸나요?', '관리 화면의 MCP용 키 관리와 마스터 비밀번호 변경이 이 계정을 기준으로 해서 고정해 둡니다.']
				] as [question, answer] (question)}
					<details class="rounded-lg border px-3 py-2">
						<summary class="cursor-pointer font-medium">{question}</summary>
						<p class="mt-2">{answer}</p>
					</details>
				{/each}
				<h3 class={sub}>키 구분</h3>
				<ul class={list}>
					<li><strong>MCP용 키</strong>: Claude에 연결할 때 사용합니다.</li>
					<li><strong>API 키</strong>: 회원가입을 받는 서비스를 만들 때 사용합니다.</li>
				</ul>
				<h3 class={sub}>만들기</h3>
				<ol class={steps}>
					<li>새 데이터베이스의 종류를 <strong>암호 DB</strong>로 고르고 dibiBox 비밀번호를 입력합니다. <strong>마스터 계정</strong>의 아이디는 dibiBox 계정 이름, 비밀번호는 지금의 dibiBox 비밀번호가 됩니다. "다른 마스터 계정 사용"을 고르면 따로 정합니다(아이디는 영문, 숫자, <code>_ - . @ +</code>로 4자 이상, 대소문자 구분 없음). 나중에 dibiBox 비밀번호를 바꿔도 암호 DB의 비밀번호는 바뀌지 않습니다.</li>
					<li>한 번만 보여 주는 <strong>복구 키</strong>를 옮겨 적습니다.</li>
					<li><strong>테이블</strong> 탭에서 테이블과 열을 만듭니다. <code>id</code>와 <code>user_id</code>는 자동으로 들어갑니다.</li>
				</ol>
				<p><strong>API 키</strong> 탭에서 <strong>API로 구조 추가 허용</strong>을 켜면 서비스가 API 키로 테이블과 열을 더할 수 있습니다. 테이블 삭제는 <strong>테이블</strong> 탭에서만 합니다. 형식은 저장소의 <code>docs/vault.md</code>에 있습니다.</p>
				<p><strong>비밀번호와 복구 키를 모두 잃으면 그 데이터는 누구도 열 수 없습니다.</strong></p>
				<p>마스터 계정의 비밀번호는 데이터베이스의 "백업과 삭제" 탭에서 마스터 아이디와 복구 키로 새로 정합니다.</p>
				<h3 class={sub}>AI 도구 연결하기</h3>
				<ol class={steps}>
					<li><strong>MCP 연결</strong> 탭의 <strong>MCP용 키</strong>에서 <strong>인증</strong>을 눌러 마스터 아이디와 비밀번호를 넣은 뒤 <strong>키 발급</strong>을 누릅니다.</li>
					<li>같은 탭의 연결 명령으로 연결합니다. 그 사용자의 데이터만 보입니다.</li>
				</ol>
				<p>조회한 내용은 연결한 AI 서비스로 전달됩니다.</p>
				<h3 class={sub}>내 서비스에서 쓰기</h3>
				<p>서비스의 서버가 API 키로 로그인 요청을 보내고, 받은 접속 열쇠를 <code>x-dibibox-user</code> 헤더에 담아 요청합니다.</p>
				{@render code(`curl ${origin}/api/${account}/암호DB이름/auth/login \\\n  -H "Authorization: Bearer $DIBIBOX_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{"login": "아이디", "password": "비밀번호"}'`, '로그인 명령')}
				<p>사용자는 서비스를 통해 현재 비밀번호를 확인하고 비밀번호와 아이디를 바꿀 수 있습니다. 이메일을 아이디로 쓸 수 있고, 마스터 계정의 아이디는 바꿀 수 없습니다.</p>
				<p>가입, 복구, 비밀번호와 아이디 변경, 탈퇴, MCP용 키 주소는 저장소의 <code>docs/vault.md</code>와 <code>client</code> 폴더에 있습니다.</p>
				<h3 class={sub}>파일을 사용자마다 잠그려면</h3>
				<p>암호 DB는 파일을 보관하지 않습니다. 서비스에서 파일마다 무작위 열쇠를 만들어 파일을 암호화한 뒤 파일 저장소에 올리고, 그 열쇠와 원래 파일 이름을 암호 DB에 저장합니다. 암호화와 복호화는 <code>client</code> 폴더의 <code>files.ts</code>를 복사해 쓸 수 있습니다.</p>
				<h3 class={sub}>알아 둘 점</h3>
				<ul class={list}>
					<li>관리 화면에는 데이터 조회와 SQL 실행이 없습니다. <code>/migrate</code>, OAuth 연결도 없습니다. 여러 변경을 함께 저장할 때는 <code>/batch</code>나 MCP의 <code>batch</code> 도구를 씁니다. 탈퇴 요청이나 비밀번호와 복구 키를 모두 잃은 사용자는 데이터베이스의 "백업과 삭제" 탭에서 아이디로 찾아 확인한 뒤 지웁니다. 데이터베이스를 만들 때의 마스터 계정은 지울 수 없습니다.</li>
					<li>테이블과 열의 이름, 행 수는 잠그지 않습니다.</li>
					<li>서버의 프로그램을 고칠 수 있는 사람이 요청을 가로채는 것은 막지 못합니다. HTTPS를 쓰세요.</li>
					<li>사용자 한 명당 10만 행까지를 권장합니다.</li>
				</ul>
			</section>

			<section id="storage" class={card}>
				<h2 class={title}>파일 저장소</h2>
				<p>데이터베이스만 쓴다면 없어도 됩니다. 이미지처럼 파일을 둘 곳이 필요할 때 버킷을 만듭니다.</p>
				<ol class={steps}>
					<li>"파일 저장소" 옆의 <strong>+</strong>로 버킷을 만듭니다. 용량 제한의 기본은 1GB이고, 0이나 빈 값이면 제한이 없습니다.</li>
					<li>버킷의 <strong>파일</strong> 탭에 끌어다 놓아 올립니다. 파일 하나는 {formatSize(data.maxUpload)}까지입니다.</li>
					<li>앱에서 올리려면 <strong>S3 키</strong> 탭에서 "키 만들기"를 누릅니다.</li>
				</ol>
				<h3 class={sub}>앱에서 S3로 쓰기 (Bun)</h3>
				{@render code(`const s3 = new Bun.S3Client({\n  endpoint: '${origin}',\n  region: 'dibibox',\n  bucket: '버킷 이름',\n  accessKeyId: process.env.S3_ACCESS_KEY_ID,\n  secretAccessKey: process.env.S3_SECRET_ACCESS_KEY\n});\nawait s3.write('images/logo.png', file);`, '코드')}
				<p>다른 S3 도구를 쓸 때는 path style 설정을 켭니다. Garage 버킷의 설정값은 그 버킷 화면에 있습니다.</p>
				<h3 class={sub}>공개 읽기</h3>
				<p>블로그의 이미지처럼 누구나 봐야 하면 버킷의 <strong>설정과 삭제</strong> 탭에서 "공개 읽기"를 켭니다. 기본은 꺼짐입니다.</p>
				{@render code(`${origin}/${account}/버킷/파일이름`, '공개 주소 형식')}
				<ul class={list}>
					<li>앞에 CDN(Cloudflare 등)을 두면 파일을 지워도 캐시 사본이 남을 수 있습니다. 올릴 때 <code>Cache-Control</code>의 <code>s-maxage</code>로 남는 시간을 줄입니다.</li>
					<li>켜면 주소를 아는 누구나 받을 수 있습니다. 올리기, 지우기, 목록 보기는 여전히 키가 필요합니다.</li>
					<li>공개 버킷에 <strong>화면으로</strong> 올리는 사진과 동영상은 촬영 위치를 지웁니다. 앱(S3)으로 올린 파일과 공개하기 전에 올린 파일은 그대로입니다.</li>
					<li>글을 지울 때 파일도 지울지는 앱에서 정해 처리합니다.</li>
				</ul>
				<h3 class={sub}>Garage 연결 (선택)</h3>
				<p>이미 Garage v2를 쓰고 있다면 "파일 저장소" 화면 아래에서 연결합니다. Garage 버킷의 파일은 전체 백업에 들어가지 않습니다.</p>
			</section>

			<section id="safety" class={card}>
				<h2 class={title}>백업과 보안</h2>
				<h3 class={sub}>백업</h3>
				<ul class={list}>
					<li><strong>데이터베이스 하나:</strong> 데이터베이스의 "백업과 삭제" 탭에서 받고 복원합니다.</li>
					<li><strong>서버 전체:</strong> <a href="/settings?tab=backup" class="underline underline-offset-4">설정의 백업</a>에서 만들고, 내려받고, 복구합니다. 자동으로 만들지는 않습니다.</li>
					<li>같은 디스크의 백업은 디스크 고장을 막지 못합니다. 내려받아 따로 보관하세요. 파일에는 모든 데이터와 암호화 키가 들어 있어, 내려받을 때와 복구할 때 비밀번호를 확인합니다.</li>
					<li>전체 복구를 하면 그 뒤에 <strong>폐기한 API 키가 다시 살아나고</strong> 비밀번호도 예전 것이 됩니다. 모두 로그아웃되며, 직전 상태는 before-restore 백업으로 남습니다.</li>
					<li>화면으로 올릴 수 있는 백업 파일은 {formatSize(data.bodyLimit)}까지입니다.</li>
				</ul>
				<h3 class={sub}>보안</h3>
				<ul class={list}>
					<li><a href="/settings" class="underline underline-offset-4">설정의 보안</a>에서 패스키를 등록하고 비밀번호를 바꿉니다. 패스키는 HTTPS 도메인이나 localhost에서만 됩니다.</li>
					<li>키는 앱마다 따로 발급하고, 필요 없는 키는 폐기합니다. 새어 나간 것 같으면 "재발급"합니다.</li>
					<li>비밀번호를 바꿔도 API 키, S3 키, OAuth로 연결한 앱은 그대로입니다.</li>
					<li>다른 기기에서 접속하려면 HTTPS를 앞에 두세요.</li>
					<li>
						HTTPS를 리버스 프록시로 붙였다면 <code>.env</code>에 <code>ADDRESS_HEADER=X-Forwarded-For</code>를 꼭 설정하세요. 설정하지 않으면 다른 사람이
						비밀번호를 5번 틀려도 내 로그인까지 10분 동안 막힙니다. 프록시 없이 직접 받을 때는 설정하지 마세요.
					</li>
				</ul>
				<h3 class={sub}>성능 측정</h3>
				<ul class={list}>
					<li><a href="/settings?tab=bench" class="underline underline-offset-4">설정의 성능 측정</a>에서 이 서버의 처리량을 재고, 동시에 몇 명까지 쓸 수 있는지 어림합니다.</li>
					<li>"내 조건으로 시험"에 가장 몰릴 때의 인원을 넣으면, 이 서버로 충분한지 판정합니다.</li>
					<li>결과는 마크다운 파일로 내려받을 수 있고, "기록 초기화"로 모두 지웁니다.</li>
					<li>약 30초 정도 소요되며 그동안 서버가 바빠지므로, 사용이 적을 때 하세요.</li>
				</ul>
				<h3 class={sub}>앱처럼 설치하기</h3>
				<ul class={list}>
					<li>Chrome과 Edge는 주소창의 설치 단추, iPhone과 iPad는 Safari의 "공유 → 홈 화면에 추가", Mac의 Safari는 "파일 → Dock에 추가"를 씁니다.</li>
					<li>HTTPS 도메인이나 localhost에서만 설치할 수 있고, 인터넷이 끊기면 쓸 수 없습니다.</li>
				</ul>
			</section>

			<section id="trouble" class={card}>
				<h2 class={title}>자주 겪는 문제</h2>
				{#each [
					['401 오류가 납니다.', '키가 틀렸거나 폐기한 키입니다. Authorization 헤더가 "Bearer 키" 형식인지, 주소의 데이터베이스가 키를 발급한 데이터베이스인지 확인하세요.'],
					['쓰기가 거절됩니다.', '/query에는 읽기 문장만 보냅니다. 쓰기는 읽기 및 쓰기 키로 /exec나 /batch에 보내세요.'],
					['QUERY_TIMEOUT(408)이 납니다.', 'SQL이 제한 시간을 넘었습니다. 인덱스를 만들거나 LIMIT으로 나눠 읽으세요.'],
					['결과가 너무 많다는 오류가 납니다.', '한 번에 10,000행까지 받습니다. LIMIT과 OFFSET으로 나눠 읽으세요.'],
					['로그인이 잠겼습니다.', '5번 틀리면 10분 동안 막습니다. 잠시 뒤에 다시 시도하세요.'],
					['패스키 버튼을 쓸 수 없습니다.', 'IP 주소로 접속하면 패스키를 쓸 수 없습니다. 도메인(HTTPS)이나 localhost로 접속하세요.'],
					['MCP의 OAuth 로그인이 되지 않습니다.', '서버의 ORIGIN 설정이 밖에서 접속하는 HTTPS 주소와 같아야 합니다.']
				] as [question, answer] (question)}
					<details class="rounded-lg border px-3 py-2">
						<summary class="cursor-pointer font-semibold">{question}</summary>
						<p class="mt-2 text-muted-foreground">{answer}</p>
					</details>
				{/each}
			</section>
		</div>
	</div>
</PageBody>
