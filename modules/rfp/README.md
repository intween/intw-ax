# RFP 작업실

`/rfp` 화면과 `/api/rfp` API는 포털의 Google 세션과 계정 승인 정책을 공유한다. 채우기와 추천은 호출자가 선택한 ID 또는 RLS로 조회한 후보로 처리한다. 증명서 발급과 서류 만료 확인은 전체 데이터 관리 권한이 필요하다.

- `fill-engine.js`, `fill-data.js`, `app/rfp/FillAuto.jsx` — **서식 채우기(현행)**. 「인트윈 입찰 관리」(Apps Script)의 제안요청서 서식 자동 작성 엔진(FILL)을 옮긴 것. 한글파일은 브라우저에서 고치고(①읽기→②규칙→③투입팀→④기준 데이터→⑤AI 남은 빈칸→⑥저장), 서버는 기준 데이터(`p2_rfp_basedata` + 명부 `p2_people` + 실적 `p2_performance`)와 Claude Opus 5.5 호출만 맡는다. Claude에는 이름 대신 S번호를 보내고 생년월일·나이·연락처는 보내지 않는다. 기준 데이터는 ★과업 DB 엑셀을 올려 바꾼다(관리자).
- `text.js`, `hwp-worker.cjs` — HWP 5·HWPX·텍스트 PDF 본문 추출
- `hwpx.js`, `requirements.js` — HWPX 분석, 요구사항 위치 표시, 채우기 및 재열기 검증
- `compare.js`, `comparePdf.js` — 본문 개정 비교와 한국어 PDF
- `recommend.js`, `ai.js` — 실적·인력 순위와 규칙 기반 조직도. 포털에서는 외부 AI 호출을 허용하지 않는다.
- `evaluation.js` — 제안요청서 평가기준(수행실적 배점) 해석, 점수가 높은 실적 조합 선택, 체크 변경 시 점수 재계산(순수 함수, 화면과 서버 공용)
- `team-plan.js`, `ai-plan.js` — 조직도 작성안(PM·부문·담당업무·주요업무 수행능력). 수행능력 문구는 사업명 없이 담당업무에 맞춰 쓰며 Claude에는 S/P 번호만 보낸다.
- `certificate.js`, `documents.js` — 재직증명서와 입력한 서류의 유효기간 계산
- `inventory.js` — 기존 Apps Script 기능별 이식 현황

합성 파일로 `npm run test:rfp`를 실행한다. 일반 HWP 5는 [한컴 파일 형식 명세](https://tech.hancom.com/python-hwp-parsing-2/)에 따른 본문 스트림을 읽는다. 보호된 파일, PDF OCR, 서식 렌더링은 지원 범위에 포함되지 않는다.
