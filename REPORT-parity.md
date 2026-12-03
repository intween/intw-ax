# INTWEEN Atlas — Apps Script 기능 이식 현황 (branch `p2/parity`)

푸시·배포·운영 Supabase 쓰기는 하지 않았습니다. 새 DB 객체는 `supabase/migrations/20261203023138_p2_parity.sql` 한 파일이며 **리드가 적용**해야 합니다.

## 1. 기능 대조표

상태: done 이식 완료 · partial 일부 · missing 미이식(이유 명시). 외부 의존: Sheets/Drive/Gmail/G2B(나라장터 API)/OCR.

| 기존 화면·기능 (Apps Script) | 상태 | 새 위치 | 외부 의존 / 비고 |
|---|---|---|---|
| 홈 타일·검색창 | done | `/` (업무 흐름별 묶음 타일 + 통합 검색) | 없음 |
| 홈 대시보드 통계 | done | `/` 상단 카드, `p2_dashboard()` RPC 1회 호출 | 인력 카드는 전체 열람 권한만 |
| 실적검색 (키워드·연도 필터, 통계) | done | `/?view=performance` 검색·연도 필터 추가 | Sheets → 기존 `p2_performance` |
| 실적 분야·연도 차트 | partial | RPC가 집계값(`performance_by_year/category`)을 제공, 홈은 요약 카드만 표시 | 차트 UI 미구현 |
| 인력현황 (이름·부서·재직 필터) | done | `/?view=people` 검색·부서·재직상태 필터 | Sheets → `p2_people` |
| 조직도 | done(기존) | `/organization` | |
| 입찰공고 목록 (검색·구분·상태·정렬·통계) | done | `/bids` | `p2_bids` |
| 나라장터 자동 수집 | partial | `/bids` ‘지금 수집’(관리자), `lib/g2b.mjs` | **G2B_SERVICE_KEY 필요.** 키가 없으면 “연결 설정 필요” 표시. 매일 자동 실행(트리거)은 미구현 — 아래 4항 |
| 수집 키워드·제외어 설정 | done | `/bids` ‘수집 키워드’ | `p2_bid_settings` |
| 공고 첨부 목록·다운로드 | partial | 상세 화면에서 나라장터 링크로 열기 | 서버 다운로드/Drive 저장은 이식하지 않음(개인 폴더 대신 사용자가 직접 내려받아 업로드) |
| 제안요청서 올리기 (HWP/HWPX/PDF) | done | `/bids` 상세 2단계(끌어다 놓기) | 기존 `/api/rfp/*` 재사용. PDF OCR은 미지원 |
| 참가자격·실적요건 | done | 상세 3단계, `lib/qualification.mjs` | 문장 추출만(추론 없음) |
| 이 공고에 필요한 서식 | done | 상세 4단계 | HWPX 목차 기준 |
| 제출할 실적·인력 고르기 + 서식 자동작성 | done | 상세 5단계 (추천 자동 선택 → 체크 → 검증·다운로드) | 기존 fill/recommend |
| 예시 RFP 10개·가상 데이터 체험 | missing | — | 실제 공고 원문이 섞여 있어 공개 저장소에 두지 않음 |
| 입찰서류 (유효기간 관리) | done | `/documents` (추가·수정·삭제, 상태는 매번 재계산) | Sheets → `p2_bid_documents`, Drive 파일은 링크로만 |
| 제안서 요건 → 템플릿 → 슬라이드 구성 | partial | `/proposal` 규칙 기반 구성 → 편집 → `.pptx` 초안 | 디자이너 PPTX 템플릿·Slides/Drive·LLM 의존 부분은 미이식. 문서에 없는 내용은 [작성 필요]로 남김 |
| PptFill (실적 슬라이드 채우기) | missing | — | Google Slides 템플릿 의존 |
| 법인카드 영수증 찍기 → 확인하고 채우기 | done | `/expenses` | 사진은 Supabase Storage `p2-receipts`(비공개). **자동 읽기(OCR)는 RECEIPT_OCR_API_KEY 필요**, 없으면 직접 입력 |
| 휴가현황 (보상휴가 FIFO·소멸 임박) | done | `/leave` | 다우오피스 사본 → `p2_leave_ledger`, 엑셀 붙여넣기 등록 |
| 연차 소진 기한 | partial | `/leave` 표(6·3개월 단계) | **알림 메일 발송 미이식**(Gmail/Resend + 스케줄러 필요) |
| 회사정보(사업자등록증 파싱 등) | missing | — | Drive 문서·OCR 의존, 이전 범위 결정과 동일하게 제외 |
| 생일 안내 메일 | missing | — | 메일 + 트리거 |
| 수주현황 / AI질의 | missing | — | 기존 앱에서도 ‘준비중’ 비활성 타일 |
| 재직증명서·증명서 메일 | 타 에이전트 | `/certificates` | 이번 작업 범위 밖 |
| 접근 관리(Access.gs) | done(기존) | 설정 → 계정 및 권한 | |

## 2. 사용자 피드백(UPDATE 1) 반영
- `제안서 도구`: 재직증명서·인벤토리 탭 삭제. 탭 순서는 작업 흐름대로 **제안요청서 읽기·개정 비교 → 서식 채우기(HWP 변환 포함) → 인력·실적 추천 → 제출서류 유효기간**. 인벤토리는 이 문서로 대체(`modules/rfp/inventory.js`는 UI에서 더 이상 쓰이지 않음).
- 상단 메뉴를 묶음(드롭다운)으로 재구성: 홈 · 인력(명부·조직도) · 실적 · 제안·입찰(입찰공고·제안서 도구·제안서 구성·입찰서류) · 증명서 발급(`/certificates`, Owner) · 경영지원(휴가·연차, 법인카드) · 설정. 키보드(Tab/Esc), 현재 위치 강조, 모바일에서는 하단 고정 메뉴. `증명서 메일` 항목 삭제.
- 홈 타일도 같은 묶음. 입찰공고·서식·추천이 한 번 클릭 거리.

## 3. 권한·데이터 결정
- 입찰공고·입찰서류: 업무 계정 전원 읽기, 쓰기·수집은 owner/editor_all.
- 휴가·연차·지출: owner/editor_all 전체, 나머지는 본인 행만(휴가는 이메일 일치, 지출은 등록자). 개인정보라 명부와 같은 원칙.
- 영수증 이미지: 비공개 버킷, `<user id>/…` 경로만 본인 읽기·쓰기(관리자는 전체 읽기).
- 합성 데이터만 사용했고 실제 회사·직원 정보, 시트 ID, 키는 커밋하지 않았습니다.

## 4. 서버 환경변수 (모두 선택, 없으면 “연결 설정 필요” 표시)
| 이름 | 용도 |
|---|---|
| `G2B_SERVICE_KEY` | 나라장터 입찰공고 수집 (공공데이터포털 활용 신청 키) |
| `RECEIPT_OCR_API_KEY`, `RECEIPT_OCR_MODEL`, `RECEIPT_OCR_ENDPOINT` | 영수증 자동 읽기(OpenAI 호환 비전 API). **설정하면 영수증 이미지가 외부 API로 전송됨** — 도입 전 승인 필요 |

미구현·후속: 매일 자동 수집(Vercel Cron은 서비스 롤 키 필요 → 정책 결정 후), 연차 알림 메일, 실적 차트, PPT 디자인 템플릿.

## 5. 검증
- `npm run test:portal` 15 pass, `npm run test:rfp` 32 pass (신규: `tests/portal/work-logic.test.mjs`, `tests/portal/parity-db.test.mjs` — PGlite로 마이그레이션 RLS·대시보드 RPC 검증).
- `next build` 통과. 이 worktree의 `node_modules`가 `../portal/node_modules` 심볼릭 링크라 Turbopack이 `next`를 찾지 못해 **`next build --webpack`으로 검증**했습니다(코드 문제 아님, 실제 체크아웃에서는 `npm run build`).
- 미검증: 실제 Supabase 적용, Storage 정책(테스트는 스텁 스키마), 나라장터 실응답, OCR, 브라우저 화면 수동 확인, 생성한 .pptx를 PowerPoint/한컴에서 여는 것(XML 정합성만 테스트).
