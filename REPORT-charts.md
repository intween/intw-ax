# 실적·인력 차트 카드 (p2/charts)

## 만든 것
- **홈 대시보드** (`components/Portal.jsx` → "실적·인력 한눈에 보기"): 실적 차트 4종, 인력 차트 3종(관리 권한만).
- **실적 화면** (`/?view=performance`): 같은 실적 차트 + 시작/끝 연도 필터.
- **명부 화면** (`/?view=people`): 인력 차트(관리 권한만).
- 카드마다 제목 + 한 줄 요약(예: "2025년 실적 42건, 전년 대비 +8건") + 차트. 로딩/오류/빈 상태는 한국어 문구.

| 카드 | 종류 |
|---|---|
| 연도별 실적 건수 | 세로 막대 |
| 연도별 계약 금액 (억/만원) | 세로 막대 |
| 분야별 실적 | 도넛 (상위 5 + 기타) |
| 상위 발주처 | 가로 막대 (건수 + 금액) |
| 부서별 인원 | 가로 막대 |
| 상근·비상근 | 도넛 |
| 직급 분포 | 도넛 |

## 구성
- `components/charts.jsx` — 의존성 없는 SVG (`BarChart`, `HBarChart`, `DonutChart`, `ChartCard`). 파랑 계열 + 회색, 값·범례 글자를 함께 표시해 색에만 의존하지 않음.
  마우스 올림/키보드 포커스 시 정확한 값 표시, `role="img"` + `aria-label` 요약, 화면에 안 보이는 표(`.cc-sr`) 제공.
- `components/ChartCards.jsx` — 데이터 로딩과 카드 구성.
- `lib/charts.mjs` — 금액 표기(억/만원), 상위 N+기타 묶기, 요약 문장 (순수 함수, 테스트됨).
- `app/api/work/charts` — `lib/work/handlers.mjs`의 `charts` 핸들러. 쿼리 `from`, `to`(4자리 연도). 비관리자에게는 인력 데이터를 비워 보냄.
- CSS는 `app/globals.css` 끝의 `.cc-*`.

## 적용할 마이그레이션 (적용하지 않음)
`supabase/migrations/20261203090000_p2_charts.sql` — `public.p2_charts(p_from, p_to)` 추가.
`security invoker` 이므로 기존 RLS 그대로 적용, `authenticated`에만 execute 부여.
금액은 쉼표·공백 제거 후 `^[0-9]+$`인 값만 합산. **이 마이그레이션을 적용해야 차트가 데이터를 표시합니다** (미적용 시 카드 자리에 오류 문구).

## 참고
- 인력 데이터에는 재직/퇴사만 있어(휴직 값 없음) 재직 비율은 상근/비상근으로 표시.
- 월별 추이는 `contract_on` 기반으로 확장 가능하나 이번에는 연도 단위까지만.

## 테스트
`tests/portal/charts.test.mjs` — 포맷·묶기·요약 문장, 그리고 PGlite로 `p2_charts` 집계(숫자 금액만 합산, 연도 범위, 잘못된 입력).
`test:portal` 20/20, `test:rfp` 39/39, `build` 통과.
