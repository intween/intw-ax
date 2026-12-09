# INTLAS 디자인·인력 관리 — QA 기록 (round 1 + round 2)

브랜치 `intlas/ui` (기준 p2/portal-20261202 @306ba36). push·배포·실DB SQL 실행 없음.

## 바뀐 것
1. **이름**: INTWEEN Atlas → INTLAS (페이지 제목 `… · INTLAS`, 헤더, 메타데이터, 증명서 PDF 제작자, 메일 표시 이름 `INTLAS <notifications@notify.intw.co.kr>`). INTWEEN 로고(`public/intween-logo.png`)는 헤더에 46px 높이로 크게 유지.
2. **디자인**: 흰 배경·파란(#0046FF) 포인트·네이비 글자·둥근 카드·부드러운 그림자, 큰 버튼, Pretendard→시스템 한글 글꼴. 색은 `app/globals.css` 맨 위 `:root` 변수. 제안서 도구·증명서 화면은 같은 변수를 써서 함께 바뀜(코드 수정 없음).
3. **푸터**: `app/layout.jsx` — 로그인 화면 포함 모든 페이지에 “© INTWEEN. All rights reserved.” / “Developed by Kyeonghun Kim”(새 탭 링크 `rel="noopener"`).
4. **관리자 영역 `/admin`**: 인력 데이터(엑셀 가져오기·행 수정·점검), 실적 데이터, 계정·권한(Owner), 활동 기록(Owner), 화면 설정(Owner). 진입은 Owner·기획실/인사팀(editor_all)만, 상단 “관리자” 버튼도 그들에게만 보임. 일반 직원이 `/admin`에 가면 홈으로 이동. 일반 화면(`/performance`)에서는 엑셀 일괄 가져오기가 빠짐.
5. **인력**: `/people`(검색·부서/직위/재직/근무형태 필터, 카드·표), `/people/<id>`(전체 프로필: 소속·직위·입사일·연락처·이메일·학력·경력/자격/교육/수상·담당 실적, 출입번호·사번 열이 생기면 자동 표시), 본인 수정(연락처·학력·사진·경력), 관리자는 전부 수정, 사진 ≤1MB(브라우저 JPEG 압축 + 서버 크기·JPEG 매직바이트 확인 + 버킷 1MB 제한), 주민번호 가림 + “보기”(Owner만, `p2_reveal_rrn(person)` 호출, 없으면 “준비 중”), 조직도 `/people/org`(끌어놓기 + 키보드[Space→방향키→Space/Esc] + 카드의 “부서 이동” 선택, 새 부서 추가, “변경 저장”).
6. **문서 출력 `/output`**: 재직/경력증명서, 명부·실적 엑셀, 제안서 서식 결과·세부계획안·PPT 초안, 작업함, 내 활동 기록을 큰 카드 버튼으로. 권한 없는 항목은 흐리게 + 안내.
7. 옛 주소 `/?view=people|performance|profile|access`, `/organization`는 새 주소로 자동 이동(`/mail`은 기존대로).

## DB (감독자가 적용) — `supabase/migrations/20261204030951_intlas_people.sql`
`p2_people`에 `phone, photo_path, sort_order` 추가 · 표 `p2_people_career`(경력·자격·교육·수상, RLS: 본인 또는 관리자) · `p2_directory()`(활동 사용자에게 공개 항목만, 퇴사자는 관리자만) · `p2_update_own_profile(person, patch)`(허용 항목 화이트리스트, 사진 이름 고정) · `p2_reorder_people(moves)`(관리자만) · 비공개 버킷 `p2-profile-photos`(1MB, image/jpeg, 보기=활동 사용자, 쓰기=본인 이름·관리자).
**적용 순서/주의**: 기존 `p2_parity`(is_manager/is_active) 뒤에 적용. 파일명의 `xxxx`는 실제 타임스탬프로 변경. 감독자가 추가할 `access_no, employee_no, person_key` 열은 이 파일에 없음(프로필은 `select *`라 열이 생기면 자동 표시). `p2_reveal_rrn(person text)` 도 별도(없으면 UI가 “준비 중”).

## Round 2 (감독자 결정 반영)
- 푸터 “© 2027 INTWEEN. All rights reserved.”
- 재직 동료의 **업무 프로필 전체**(사번·소속·직위·근무형태·입사일·근속·이메일·전화·학력·경력·자격·교육·수상·출입번호·담당 실적)를 모든 활동 사용자가 봄. 생년월일·성별·주소·개인 이메일·인사 메모·주민번호는 관리자만(주민번호는 가림, 원문은 Owner·30초 후 자동 가림). 퇴사자 프로필은 관리자만. 마이그레이션: `p2_directory` 확장, `p2_people_career` 읽기 정책, `p2_person_performance()`, `p2_private.is_current()`.
- 전화번호 한 칸: 마이그레이션이 `p2_people_private.phone` → `p2_people.phone` 복사(비어 있는 곳만) 후 비공개 열 삭제.
- 주소는 사번(`/people/INTW-0012`), 옛 관리번호도 계속 열림. 목록·조직도·내 프로필 링크는 사번 사용.
- 관리자 › 출입번호(`/admin/cards`: 추가·수정·삭제·구성원 연결), 프로필에 출입번호 표시, 인사 메모 편집.
- 테스트: DB 테스트에 동료 학력·경력 열람, 퇴사자 경력 숨김, 실적 표 직접 조회 불가+함수 열람, 전화번호 병합, 민감 열 미노출 추가(portal 38개).
- 주의: 이 마이그레이션은 `20261204022409`/`022723`(person_key·p2_access_cards) 뒤에 적용. DB 테스트는 vault가 없어 해당 열만 흉내 냄.

## 확인한 것
- `npm run test:portal` 35 통과(새 테스트 포함), `npm run test:rfp` 75 통과, `npm run build` 통과.
- 새 테스트: `tests/portal/intlas-people-db.test.mjs`(PGlite로 마이그레이션 실행 — 목록 공개 항목만·퇴사자 숨김, 본인 수정 허용 항목·남의 행/사진 거부, 사진 버킷 정책·1MB, 경력 RLS, 순서 저장 관리자만, anon 거부), `tests/portal/people-logic.test.mjs`(필터, 조직도 이동·변경분 계산, 사진 이름·JPEG 확인, 프로필 항목, 입력 검증, 이미지 축소 계산). 합성 데이터만 사용.
- 화면(Playwright, 개발 서버 `/qa-preview/<이름>` 가짜 데이터): 로그인·홈·구성원·프로필·조직도·문서 출력·관리자를 **1440 / 1024 / 375** 폭에서 캡처 — 가로 스크롤 없음. 모바일에서 메뉴 버튼으로 접힘(≤1060px).
- 동작(Playwright): 조직도 키보드 이동(Space→→→Space)·Esc 취소·되돌리기, 마우스 끌어놓기, 선택 상자 이동 → “N명 변경됨” 저장 막대 표시; 구성원 검색·필터; 프로필 수정 폼 열림; 주민번호 “보기” 버튼 호출.
- 코드 리뷰(새 컨텍스트 서브에이전트): 권한·RLS 결함 없음. 반영한 지적 — ①주민번호 RPC 인자명을 감독자 함수 `p2_reveal_rrn(p_employee_id)`에 맞춤(그전엔 항상 ‘준비 중’), 중복 활동 기록 제거 ②조직도 저장 시 바뀐 칸은 전체 순서를 다시 번호 매김(+테스트) ③Esc는 집기 직전 배치로만 복원, 포커스를 잃으면 집기 해제 ④사진 업로드는 Content-Length 없으면 거부.
- (해결됨, round 2) 전화번호는 `p2_people.phone` 하나로 합침.

## 알려진 한계 / 후속
- **실제 DB·로그인 없이 점검**: 로컬에 Supabase 접속 정보가 없어 API↔DB 왕복(저장·사진 업로드·서명 URL·RPC)은 단위·PGlite 테스트까지만 확인. 배포 전 스테이징에서 사진 업로드·본인 수정·조직도 저장·주민번호 RPC를 한 번씩 눌러볼 것.
- 부서는 자유 텍스트 열이라 “부서 순서”(칸 정렬)는 가나다순 고정, 칸 안 순서만 저장(`sort_order`). 부서 이름 바꾸기·삭제 전용 UI 없음(모든 사람을 옮기면 칸이 사라짐).
- `modules/rfp/comparePdf.js`의 개정 비교 PDF 머리글에 “INTWEEN Atlas”가 남아 있음(RFP 모듈은 다른 에이전트 담당이라 손대지 않음, 해당 테스트도 그 문자열을 확인함).
- 예시 문서 관리 화면은 제안서 도구(`/rfp`)의 기능이라 관리자 홈에서 링크만 제공.
- 프로필 수정·주민번호 조회는 활동 기록(`people.profile_edit`, `people.rrn_view`)에 남기지만 활동 화면의 분류 필터에는 ‘기타’로 보임.
- 홈의 “현황/차트”는 기존 컴포넌트를 그대로 사용(색만 새 변수).

## Round 3 (차트 색·입력칸 통일)
- `p2/portal-20261202`를 먼저 병합(충돌 없음). 병합 후 portal 38/38, rfp 94/94, build 통과.
- **차트 색**: `app/globals.css` 맨 위 `:root`에 `--chart-1..7`(파랑 #0046FF · 네이비 · 연한 파랑 · 회색), `--chart-accent`(주황, 강조 1색), `--chart-grid`를 한 번만 정의. `components/charts.jsx`는 이 변수만 사용(그라데이션 없음, 단색 면, 얇고 연한 격자). 숫자는 천 단위 쉼표(`ko-KR`), 축·값 글자 12px. 홈·수행실적·관리자의 모든 차트가 같은 컴포넌트라 함께 바뀜.
- **입력칸**: 모든 text 계열 input/select/textarea에 높이 ≥36px, 좌우 12px, 1px 테두리, 8px 모서리, 14px 글자, 파란 포커스 링. `:where()`로 우선순위 0이라 큰 검색창 등 개별 화면 스타일은 그대로 우선하고, `app/rfp`도 코드 수정 없이 적용됨. 전역 포커스 윤곽선도 브랜드 파랑으로.
- **확인**: 개발용 `/qa-preview/charts`(가짜 데이터: 막대·가로막대·도넛·입력칸)를 1440/1024/375에서 캡처해 확인, 가로 스크롤 없음.
- **한계**: `app/rfp` 안의 인라인 스타일로 정한 입력칸은 바뀌지 않을 수 있음(다른 담당). 실제 데이터 차트는 DB 연결 없이 합성 데이터로만 확인.

## ROUND 4 (한 사람 = 계정 1개, 이메일 메인+서브)
- `p2/portal-20261202` 병합 후 시작(충돌 없음).
- **마이그레이션** `supabase/migrations/20261209060000_intlas_person_emails.sql` (적용 순서: 20261204030951 이후, supervisor가 MCP로 적용; 실제 이메일·이름 값 없음)
  - `p2_people_emails`(email lower·trim 고유, 사람당 메인 1개 부분 unique index, RLS: 매니저 전체·본인 목록 읽기, 쓰기는 함수로만). 기존 `p2_people.email`은 메인으로 이관. 두 방향 트리거로 `p2_people.email`을 메인의 복사본으로 유지.
  - 본인 판정: `my_person()`/`my_emails()`; `owns_person`(경력·셀프 수정·사진), `p2_people` 읽기, 실적·휴가 본인 행, 동료 실적이 모두 이메일 목록 기준. `owns_person`은 이제 활성 권한(is_active)도 요구(승인 전 pending은 본인 자료 수정 불가).
  - 권한은 사람 단위: `effective_role`이 같은 사람의 모든 이메일의 지정 권한 중 가장 높은 것을 적용; `p2_set_workspace_role`은 사람의 모든 이메일에 같은 값을 기록. 서브 이메일로 들어온 로그인은 승인 대기 목록에 안 뜸.
  - `p2_list_workspace_accounts`: 사람 단위 목록(메인 이메일 + 서브 N개), 연결 안 된 이메일은 employee_id=null.
  - 관리: `p2_add_person_email / p2_remove_person_email / p2_set_main_email`(매니저·owner), 중복(다른 사람에 연결)은 23505, 메인 삭제 23514. `p2_request_email_link`(본인) → `p2_decide_email_link`(Owner 승인).
- **화면**: 프로필에 "이메일" 섹션(메인/서브, 메인으로 지정·삭제·추가는 매니저만, 본인은 목록 + 연결 요청), 관리자 계정 목록은 사람 단위 + "명부 미연결"·"사람에 연결"(명부 검색 후 선택) + Owner용 연결 요청 승인. "내 프로필"과 홈 인사말도 서브 이메일로 연결. 활동 기록은 "이메일 연결 변경 · 사번"만, 이메일 값은 남기지 않음.
- **테스트**: `tests/portal/person-emails-db.test.mjs`(PGlite: 이관, 정규화, 중복·메인 삭제 거부, 서브 로그인 본인 판정, 사람 단위 권한/목록, 요청·승인, 실적 연결) + `people-logic`(정규화·본인 판정). portal 42/42, rfp 115/115, build 통과. 375/1024/1440 프로필 화면 캡처 확인(375 가로 넘침 하나 고침).
- **한계**: 실제 DB·MCP 왕복은 못 해 봄(PGlite 한정). 마이그레이션 적용 전에는 API가 예전 방식(명부 이메일 하나)으로 되돌아가 동작. `p2_works` 작성자 이름 조회(`p2_works_team`)와 활동기록·작업함 `user_email`은 로그인 이메일 단위 그대로. 경훈님·임준수 연결은 적용 후 supervisor SQL로.
