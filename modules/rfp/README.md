# modules/rfp — 문서·증명서·RFP 기능 (Apps Script 이식)

범위: `modules/rfp`, `app/api/rfp`, `app/rfp`, `tests/rfp`. 인벤토리 전체는 `inventory.js`(화면 `/rfp` > 인벤토리)에 있다.

## 보안 경계
- `guard.js`: 통합 담당이 `registerRfpAuth(resolver)`로 연결하기 전에는 모든 `/api/rfp/*`가 503으로 차단된다. 연결 후에도 owner/editor + 승인 상태만 허용한다. 자기 데이터만 보는 member 정책·RLS는 통합 담당 영역이다.
- 모듈은 DB·Drive·시트에 접근하지 않는다. 인력·실적·서류 자료는 호출자가 권한 범위 안에서 전달한다.
- 업로드 파일은 저장·로그하지 않는다. 요청 본문 4MB 제한(Vercel 함수 한도 안쪽). 오류 응답은 일반화한다.
- 외부 AI는 `RFP_AI_ENABLED/RFP_AI_ENDPOINT/RFP_AI_API_KEY`가 모두 있을 때만 켜진다(기본 꺼짐, 규칙 기반 초안 제공).

## 알려진 한계
- HWP 바이너리·스캔 PDF(OCR)·PPT 구성은 미지원. 한컴 실제 렌더링은 미검증.
- `next.config.mjs`의 `serverExternalPackages: ['pdfjs-dist']`가 필요하다(번들 시 PDF 열기 실패 확인). 통합 시 유지할 것.

## 테스트
`npm run test:rfp` (합성 fixture만 사용).
