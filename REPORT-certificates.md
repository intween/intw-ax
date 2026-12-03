# REPORT — 증명서 발급 영역 (branch `p2/certificates`)

## 무엇이 바뀌었나
- **`/certificates`** (nav “증명서 발급”, 홈 타일 “증명서 발급”). `useWorkspaceSection('tab')` 탭, 뒤로가기 시 탭 복원.
  1. **발급** — 명부 검색 + 부서별(조직도식) 체크박스, 재직/경력, 용도, 발급일(기본 오늘 KST), 사람별 인라인 입력(입사일·퇴사일·생년월일·성별·주소·부서·직위·담당업무; 명부에 없는 값은 비워 둠, 필수값(입사일 등) 없으면 발급 거부), 미리보기(첫 사람 PDF), PDF / ZIP / HWPX / PDF+HWPX 다운로드, 경고 목록.
  2. **메일 발송**(Owner) — 기존 수동 PDF 업로드 경로 유지 + “명부에서 바로 발급해서 보내기”(선택 → PDF 자동 생성 → 수신자 이메일=명부 이메일(수정 가능) → 기존 검토 화면 → 발송). `/api/mail`·발신/회신 주소·Owner 전용 발송은 그대로.
  3. **양식 관리**(Owner) — 재직/경력 HWPX 업로드, 양식 안 텍스트 조각 목록에서 항목(성명/주민번호/주소/부서/직위/기간/증명문구/발급일/워터마크/용도/담당업무) 클릭 연결 + 자동 감지, 회사명·대표이사·주소, 직인(PNG/JPG).
  + 최근 발급 이력(Owner, 누가·종류·인원·용도만; 개인 값 없음).
- `/mail` → `/certificates?tab=mail` 리다이렉트. `WorkspaceShell.jsx`는 기존 `mail` 항목 한 줄만 변경(id `mail` 유지, 링크/라벨만 교체 — 다른 분기 로직 불필요).
- **HWPX**: `modules/rfp/certificate.js`의 renderCertificate(run 치환, PrvText, 워터마크 제거, 띄운 성명, 재열기 검증)를 그대로 쓰되 종류(재직/경력), 발급일 지정, 용도·담당업무 항목, 퇴사일 기간, 연결 안 된 주민번호 형태 문구 경고, `listRuns`/`guessMapping`을 추가. 양식·연결·직인은 **비공개 버킷**에서 읽고 저장소(git)에는 없음.
- **PDF**: `modules/certificates/pdf.js` (pdf-lib). 띄운 제목+이중선, 테두리 표, 증명문구, 발급일, 회사명/대표이사/직인. 경력증명서는 인적사항·근무기간·부서/직위·담당업무·용도.
  - **중요 발견**: `@fontsource/noto-sans-kr`의 `korean-400` 파일은 한글 일부만 포함(나머지는 유니코드 조각 0~119). 그래서 `fonts.js`가 CSS의 unicode-range로 필요한 조각만 골라 글자별로 임베드한다. (기존 `modules/rfp/comparePdf.js`는 `korean-400` 하나만 써서 같은 글리프 누락 가능 — 이번에 건드리지 않았음, 별도 수정 권장.)
- 주민번호는 `YYMMDD-N******`만 생성(뒷자리 6자리 생성·저장 없음). 생년월일/성별은 요청 처리 중에만 쓰고 저장·로그 안 함.

## 마이그레이션 (리드가 적용)
- `supabase/migrations/20261203100000_p2_certificate_templates.sql`
  - private bucket `certificate-templates` + `storage.objects` 정책 4개(Owner 전용 select/insert/update/delete, `p2_private.access_level()`).
  - `p2_certificate_log` (RLS: Owner 조회, owner/editor_all 본인 이름으로만 insert).
- `next.config.mjs`: `/api/certificates/*` 폰트 파일 트레이싱 추가.

## 권한
- 발급/명부: owner + editor_all(`allRoles`; 명부 전체 열람 가능한 역할). 일반 editor/member/pending 403, 홈 타일은 `manage`에게만 보임, 페이지는 리다이렉트.
- HWPX·직인은 비공개 버킷이 Owner 전용이라 **editor_all은 PDF(직인 없음)만** 가능(HWPX 요청은 403 안내). 서비스 키를 쓰지 않는 설계의 결과.
- 양식 관리·이력·메일: Owner. 모든 POST는 same-origin 검사.
- nav 링크는 기존 항목처럼 Owner에게만 보임(shell 필터 변경 금지 지침). editor_all은 홈 타일로 진입.
- Member 본인 증명서는 미구현(숨김).

## 테스트 방법
- `npm run test:rfp` (39 pass), `npm run test:portal` (5 pass; 새 `tests/portal/certificates.test.mjs`는 PGlite로 버킷 정책·이력 RLS 검증), `npm run build` 통과.
  - 이 worktree는 `node_modules`가 심볼릭 링크라 build 시 Turbopack root 오류가 나서, 빌드 확인 때만 임시로 `turbopack.root: '..'`를 넣었다가 되돌림(커밋에 없음).
- 새 테스트 `tests/rfp/certificates.test.js`: 합성 구조화 HWPX(표 라벨/값) 치환·PrvText·워터마크·라벨 유지, 마스킹, PDF 한글 임베드(pdfToText 왕복), 핸들러 권한/출처/ZIP/퇴사자·누락 검증/업로드·연결 검증. 모두 합성 값.
- 수동: Owner로 `/certificates?tab=templates`에서 실제 `재직증명서_양식.hwpx` 업로드 → “자동 감지 적용” 확인(성명 3글자 띄움·주민번호·기간·증명문구·발급일·워터마크) → 부서/직위/주소는 클릭으로 연결 → 저장 → 발급 탭에서 HWPX 받기 → 한컴에서 확인. 실제 Supabase/브라우저 UI 클릭 확인은 이 환경에서 못 했음(자격 증명 없음).

## 열린 이슈
- 부서·직위가 샘플 문구와 같은 글자인 경우(같은 문구를 두 항목에 연결 불가) 등 실제 양식 특성은 실물로 확인 필요.
- 양식 안 문구가 `<hp:t>` 하나로 안 나뉘어 있으면(run 분할) 연결 목록에서 조각으로 보임 → Apps Script와 동일 한계.
- HWP(바이너리) 업로드 미지원(HWPX만). `app/rfp/RfpClient.jsx`의 옛 재직증명서 탭은 손대지 않음(다른 에이전트가 제거) — `/api/rfp/certificate`는 남아 있음.
- 홈 타일: `/rfp?tool=cert` 타일 제거, 메일 타일을 `증명서 발급`으로 교체.
