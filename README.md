# INTLAS (인트윈 아틀라스 → INTLAS)

INTWEEN(인트윈) 사내 업무 허브. 구성원·조직도·실적·입찰·제안서 도구·증명서·경영지원을 한곳에서 씁니다. (이전 이름: INTWEEN Atlas, 제안요청서 AX)

Next.js(App Router) + Supabase(RLS) 앱입니다. 인력과 실적은 Supabase RLS에 따라 조회하며 문서 도구도 같은 범위를 사용합니다.

## 화면 지도 (주소 → 하는 일)

| 주소 | 대상 | 내용 |
| --- | --- | --- |
| `/` | 모두 | 홈: 검색, 현황, 바로가기. 로그아웃 상태면 로그인 안내 |
| `/people` | 모두 | 구성원 목록(검색·부서/직위/재직/근무형태 필터). 공개 항목만 |
| `/people/<사번>` (예: `/people/INTW-0012`, 옛 관리번호도 열림) | 모두(재직자), 퇴사자는 관리자 | 업무 프로필(사번·소속·연락처·학력·경력·자격·출입번호·담당 실적·사진). 본인은 연락처·학력·사진·경력 수정, 관리자는 전부 수정, 인적사항·주민번호(가림)는 관리자만 |
| `/people/org` | 모두 보기, 관리자 편집 | 조직도. 끌어놓기·키보드·부서 선택으로 이동 후 ‘변경 저장’ |
| `/performance` | 모두 | 수행실적 검색·내 실적 추가 |
| `/output` | 모두 | 문서 출력 허브(증명서·엑셀·제안서 서식·작업함) |
| `/bids` `/rfp` `/proposal` `/documents` | 모두 | 입찰·제안 업무 도구 |
| `/leave` `/expenses` | 모두 | 경영지원 |
| `/me` | 모두 | 내 프로필로 이동(명부에 없으면 이름·부서만 수정) |
| `/admin/...` | Owner·기획실/인사팀 | 관리자: `people`(엑셀 일괄 갱신) · `performance` · `access`(Owner) · `cards`(출입번호) · `activity`(Owner) · `display`(Owner) |

옛 주소 `/?view=people|performance|profile|access`, `/organization`, `/mail`은 새 주소로 자동 이동합니다.

## 폴더 안내 (인수인계용)

- `app/<화면>/page.jsx` 서버에서 권한 확인 후 화면을 그림 · `…Client.jsx` 브라우저 쪽 화면
- `app/api/**` 서버 API(권한·검증은 여기와 DB RLS 양쪽에서 확인). 인력은 `api/people`, 조직도 저장은 `api/org/reorder`
- `components/WorkspaceShell.jsx` 모든 화면의 공통 틀(상단 메뉴·‘관리자’ 버튼). 메뉴를 바꾸려면 이 파일의 `navGroups`만 고칩니다
- `app/layout.jsx` 모든 페이지 푸터(© INTWEEN, Developed by …)
- `app/globals.css` 디자인 전부. 맨 위 `:root` 의 색 변수(`--blue`, `--navy` …)를 바꾸면 전체 색이 바뀝니다
- `lib/people.mjs` 인력 화면 계산(검색 필터·조직도 이동·프로필 항목) — 테스트 있음 · `lib/people-photo.mjs` 사진 규칙(서버)
- `supabase/migrations/` DB 변경 기록. 새 DB 변경은 여기에 파일로 추가하고 담당자가 적용합니다
- `app/qa-preview/<이름>` 개발 서버 전용 화면 점검(가짜 데이터, 운영에서는 404)
- 제안서·세부계획안 도구(`app/rfp`, `modules/rfp|plan|works`)는 별도 문서 [modules/rfp/README.md](modules/rfp/README.md)

## 인력·권한 요약

- 구성원 목록·업무 프로필은 DB 함수 `p2_directory()`로 모든 활동 사용자에게 열립니다(재직자의 사번·소속·연락처·학력 등). 명부 표(`p2_people`) 자체는 본인·관리자만 읽습니다. 경력은 `p2_people_career` RLS, 담당 실적은 `p2_person_performance()`로 열립니다. 퇴사자는 관리자만.
- 생년월일·성별·주소·개인 이메일·인사 메모는 `p2_people_private`(관리자 전용). 주민번호는 관리자에게 가린 값(`p2_rrn_masked`), Owner만 ‘보기’(`p2_reveal_rrn(p_employee_id)`, 30초 뒤 자동 가림, 조회 기록은 DB가 남김).
- 전화번호는 `p2_people.phone` 한 곳만 씁니다. 출입번호는 `p2_access_cards`(관리자 › 출입번호).
- 프로필 사진: 비공개 저장소 `p2-profile-photos`, JPEG 1MB 이하(브라우저가 줄이고 서버·DB가 다시 확인), 화면에는 1시간짜리 서명 주소로만 표시.
- 조직도·부서 변경 저장은 `p2_reorder_people()`(관리자만).

## 권한 (계정)

| 로그인 계정 | 기본 접근 | Owner가 부여할 수 있는 접근 |
| --- | --- | --- |
| 확인된 사내 `@intw.co.kr` | Editor · 일치하는 본인 명부, 본인 실적 및 프로필 | Editor · 전체 자료 |
| 확인된 외부 Google 계정 | 승인 대기 | Member · 본인 실적 및 프로필, 또는 Editor · 전체 자료 |
| 비공개 허용 목록의 Google 계정 | Owner · 전체 자료 및 권한 관리 | Owner 허용 목록은 DB 관리자 관리 |

자기 실적은 담당자 이메일이 확인된 로그인 이메일과 일치하는 기록입니다. 전체 자료를 관리할 수 있는 계정에서 담당자를 지정할 수 있습니다. 프로필은 직접 입력하며, 확인된 사내 이메일에 대응하는 명부 정보는 입력란의 예시로만 표시합니다.

## 실행 및 검증

Node.js 22 이상을 사용합니다. 환경변수 이름은 [.env.example](.env.example)을 참고하세요.

```sh
npm ci
npm run test:portal
npm run test:rfp
npm run build
npm run dev
```

테스트는 합성 데이터와 임시 로컬 PostgreSQL을 사용합니다. 실제 명부·실적·문서, 비밀키, 관리자 계정 목록은 소스, 테스트 및 작업 로그에 넣지 않습니다.

### 엑셀과 문서

- 관리 권한이 있는 계정에서 XLSM/XLSX 시트를 선택하고 검증 결과를 확인한 뒤 반영합니다. 통합명부의 식별자는 관리번호, 실적의 식별자는 실적 ID(원본 순번 포함)입니다. 같은 식별자를 가져오면 해당 행을 갱신하며 오류가 있으면 일괄 반영을 취소합니다. 시트·행 오류가 있을 때는 양식의 필수 열과 값을 확인하세요.
- 통합명부는 원본의 기준 시트를 사용합니다. 조회용 시트까지 가져오면 같은 인력이 중복될 수 있습니다. 이메일이 없는 행은 관리번호로 보존되며 자기 명부와 연결되지 않습니다.
- 내려받기에는 계정이 조회할 수 있는 범위만 포함됩니다. XLSM 매크로를 실행하지 않습니다.
- RFP 작업실에서 HWP 5·HWPX·텍스트 PDF 본문을 읽고 버전을 비교합니다. 화면에서 선택한 인력·실적으로 빈 HWPX를 채우고 재열기 검증 후 내려받습니다. 증명서는 재직 명부로 작성합니다.
- 보호된 HWP와 스캔 PDF, 한컴 렌더링, 서류 유효기간 영구 저장, 외부 AI 조직도, 공고 수집 및 PPT 자동작성은 별도 상태로 인벤토리에 기록했습니다. 현재 조직도는 명부 재직기간을 활용한 규칙 기반 초안이며 분야 경력은 별도 확인이 필요합니다. [기능 인벤토리](modules/rfp/inventory.js)

## 기존 프로젝트 배포

- Git 기능 브랜치는 [intween/intw-ax](https://github.com/intween/intw-ax)에만 올립니다. 로컬 `origin`에 push URL이 여러 개면 canonical URL을 직접 지정합니다.
- 기존 [Vercel intw-ax 프로젝트](https://vercel.com/intween-temp/intw-ax)의 보호 설정을 유지합니다. 기존 설정 문서상 연결 저장소는 `khkimintw/intw-ax`입니다. 실제 Preview 연결은 프로젝트 설정에서 확인합니다.
- 기존 Supabase 프로젝트 `oancjcvjtpbipodewjki`에 P2 마이그레이션을 적용합니다. 복구된 기존 테이블은 그대로 보존하고 앱 클라이언트 역할의 접근만 회수합니다. P2 테이블에서 구 자료를 가져오지 않습니다.
- 운영자가 Google OAuth를 기존 Supabase 프로젝트에서 설정하고 Google 외 로그인 공급자를 비활성화합니다. Google 설정의 콜백은 Supabase Auth 콜백을 사용하고, Supabase 리디렉션 허용 목록에는 검증할 포털 주소의 정확한 `/auth/callback`을 등록합니다. 비밀값은 해당 공급자 설정에서 입력합니다. [Supabase Google 로그인 설정](https://supabase.com/docs/guides/auth/social-sign-in/auth-google)
- DB 관리자 터미널에서 `scripts/provision-p2-owners.sh`를 실행해 지정된 네 Owner 이메일을 비공개로 입력합니다. 연결 비밀번호는 로컬 `pgpass`에서 제공하고, 프로젝트 인증서를 검증할 수 있도록 `PGSSLROOTCERT` 또는 PostgreSQL 클라이언트 신뢰 저장소를 설정합니다. 입력값을 채팅이나 파일에 붙여넣지 않습니다.
- 보호된 Preview에서 실제 Google 로그인·계정별 읽기와 쓰기·엑셀 반영을 확인한 후에만 production을 게시합니다. 실제 파일은 합성 시트로 흐름을 먼저 확인하고 민감 열이 제거된 상태에서 승인된 운영 화면을 통해서만 가져옵니다.
