<!-- 사용 설명서의 첫 항목. dibiBox가 무엇이고 왜 만들었는지 소개한다. -->
<script lang="ts">
	import { Archive, Database, HardDrive, KeyRound, Plug } from '@lucide/svelte';
	import Logo from '#lib/components/logo.svelte';

	let { class: className, title, sub, list }: { class: string; title: string; sub: string; list: string } = $props();

	const boxes = [
		{
			icon: Database,
			name: '데이터베이스 칸',
			text: '주소는 GitHub의 "사용자명/저장소명"처럼 "계정명/디비이름"이에요. 데이터베이스마다 파일이 따로 있어서 프로젝트끼리 서로 간섭하지 않아요. 만들고, 테이블을 고치고, SQL을 실행하고, API 문서까지 바로 볼 수 있어요.'
		},
		{
			icon: KeyRound,
			name: 'API 키 칸',
			text: '키는 데이터베이스마다 따로 받아요. 읽기 키는 dbx_ro_, 읽기 및 쓰기 키는 dbx_rw_로 시작해서 이름만 봐도 알 수 있어요. 키 원문은 발급할 때 한 번만 보여 주고, 서버에는 알아볼 수 없는 형태로만 남겨요.'
		},
		{
			icon: Plug,
			name: 'MCP 칸',
			text: 'AI 도구에 주소 하나만 넣으면 "테이블 뭐 있어?" 하고 바로 물어볼 수 있어요. API 키나 OAuth 로그인으로 연결하고, 사용 안내(SKILL.md)를 함께 건네줘서 AI가 구조부터 확인하고 안전하게 쿼리하도록 도와줘요.'
		},
		{
			icon: HardDrive,
			name: '파일 저장소 칸',
			text: '기본은 dibiBox 서버 안에 두는 S3 호환 저장소예요. Garage를 연결해 두면 버킷을 만들 때 어디에 둘지 고를 수 있고, 앱 코드는 똑같아요. 블로그 이미지처럼 공개할 파일은 버킷의 공개 읽기를 켜면 돼요.'
		},
		{
			icon: Archive,
			name: '백업 칸',
			text: '계정, 데이터베이스, dibiBox 저장소의 파일, 암호화 키를 압축 파일 하나로 백업하고 그대로 되돌릴 수 있어요. Garage에 둔 파일은 담기지 않아요.'
		}
	];

	const guards = [
		['조회는 늘 조회만', 'query는 어떤 키로 불러도 읽기 전용이에요. 쓰기는 exec와 batch에서만 받아요.'],
		['상자 밖으로 못 나가게', '다른 파일을 붙이거나 밖으로 복사하는 문장(ATTACH, VACUUM INTO)은 막아요.'],
		['오래 붙잡지 않게', '10초가 넘는 SQL은 끊고, 데이터베이스 하나는 동시에 3개까지만 실행해요.'],
		['로그인 지키기', '5번 틀리면 10분 쉬어 가고, OIDC 로그인도 쓸 수 있어요.'],
		['사진 속 위치', '공개 버킷에 올리는 사진과 동영상은 촬영 위치를 지우고 저장해요.'],
		['백업도 한 번 더', '백업을 내려받거나 복구할 때는 비밀번호를 다시 확인해요.']
	];

	const questions = [
		['PocketBase나 Supabase와 뭐가 달라요?', '그쪽은 인증까지 다 갖춘 백엔드이고, dibiBox는 데이터베이스와 파일만 맡아요. 인증이 필요하면 원하는 도구를 함께 쓰면 돼요(암호 DB만 로그인을 직접 맡아요).'],
		['SQLite로 충분해요?', '개인 프로젝트와 작은 서비스에는 넉넉해요. 궁금하면 설정의 성능 측정 탭에서 내 서버로 직접 확인해 보세요.'],
		['다른 언어에서도 쓸 수 있어요?', 'HTTP와 JSON으로 주고받으니 Hono, FastAPI 같은 환경에서도 쓸 수 있어요.'],
		['데이터베이스 파일은 암호화되나요?', '일반 DB는 아니에요. 그래서 서버와 백업 파일을 잘 지키는 게 중요해요. 값을 사용자마다 잠그고 싶으면 암호 DB를 만드세요.'],
		['백업할 때 뭘 챙겨야 해요?', '설정의 백업에서 "백업 만들기"를 누르고, 내려받아 서버 밖에 보관하세요. Garage의 파일은 Garage 쪽에서 따로 백업해야 해요.']
	];
</script>

<section id="intro" class={className}>
	<h2 class={title}>소개</h2>
	<Logo class="flex-col self-center py-2 text-2xl" markClass="size-20" />
	<p class="text-base">
		<strong>내 서버에 두는 작은 DB 상자.</strong> dibiBox는 개인 프로젝트에 필요한 데이터베이스와 파일 저장소를 내 서버에서 가볍게
		꺼내 쓰는 셀프호스팅 서버예요.
	</p>

	<h3 class={sub}>이런 마음에서 시작했어요</h3>
	<p>
		새 프로젝트를 시작할 때마다 데이터베이스 서버를 따로 세우고, 인증과 저장소를 붙이고, 설정을 맞추는 일이 늘 반복됐어요. 정작 하고
		싶은 건 화면을 만들고 기능을 붙이는 일인데 말이죠.
	</p>
	<p>
		그래서 이렇게 생각해 봤어요. 데이터베이스는 상자에 하나씩 담아 두고, 필요할 때 주소와 키만 받아서 쓰면 어떨까. 새 프로젝트는 앱
		배포만 신경 쓰고, 데이터와 파일은 dibiBox가 맡는 그림이요.
	</p>
	<p>무엇보다 직접 해 보고, 돌아가는 걸 눈으로 보고, 내 서버에 내 것으로 두는 게 좋아서 만들었어요.</p>

	<h3 class={sub}>덜어낸 것과 남긴 것</h3>
	<p>다 갖춘 백엔드 서비스는 편하지만, 작은 프로젝트에는 쓰지 않는 기능까지 함께 따라와요. dibiBox는 반대로 꼭 필요한 것만 남겼어요.</p>
	<ul class={list}>
		<li><strong>덜어낸 것:</strong> 소셜 로그인, 이메일 인증 같은 범용 인증 서비스, 특정 프레임워크에 묶이는 SDK</li>
		<li><strong>남긴 것:</strong> 프로젝트별 SQLite 데이터베이스, 접속 주소, 데이터베이스별 API 키, AI가 바로 쓰는 MCP, S3 호환 파일 저장소</li>
	</ul>
	<p>딱 하나 예외가 암호 DB예요. 사용자마다 데이터를 잠그려면 누구인지 알아야 해서, 이 종류만 아이디와 비밀번호 로그인을 dibiBox가 맡아요.</p>
	<p>인증과 프레임워크는 원하는 걸로 고르면 돼요. 정답이 있는 건 아니고, 내 프로젝트에 맞는 조합이 제일 좋은 조합이에요.</p>

	<h3 class={sub}>상자 속 구경</h3>
	<div class="grid gap-3 sm:grid-cols-2">
		{#each boxes as { icon: Icon, name, text } (name)}
			<div class="flex flex-col gap-2 rounded-xl border p-4">
				<p class="flex items-center gap-2 font-bold"><Icon class="size-4" />{name}</p>
				<p class="text-muted-foreground">{text}</p>
			</div>
		{/each}
	</div>

	<h3 class={sub}>보이지 않는 곳의 안전장치</h3>
	<p>상자는 가볍지만 자물쇠는 꼼꼼하게 달았어요.</p>
	<ul class={list}>
		{#each guards as [name, text] (name)}
			<li><strong>{name}:</strong> {text}</li>
		{/each}
	</ul>

	<h3 class={sub}>이름과 로고 이야기</h3>
	<p><strong>dibi</strong>는 DB를 소리 나는 대로, <strong>Box</strong>는 상자예요. 합치면 "데이터베이스 상자"가 돼요.</p>
	<p>
		로고는 둥근 사각형 네 칸이에요. 그중 주황 칸 하나가 살짝 기울어 있는데, 상자에 막 들어가는 중인 데이터베이스예요. 짙은 남색은
		듬직하게 받쳐 주고, 주황은 지금 쓰는 데이터베이스를 가리켜요.
	</p>

	<h3 class={sub}>자주 묻는 질문</h3>
	<dl class="flex flex-col gap-2">
		{#each questions as [question, answer] (question)}
			<div>
				<dt class="font-bold">{question}</dt>
				<dd class="text-muted-foreground">{answer}</dd>
			</div>
		{/each}
	</dl>

	<p>이제 <a href="#start" class="underline underline-offset-4">처음 시작하기</a>를 따라 첫 상자를 열어 보세요.</p>
</section>
