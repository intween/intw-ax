/** Apps Script → Next.js 기능 인벤토리. status: done(이식·테스트) | partial | blocked(외부 결정/권한 필요) | out(범위 밖 담당) */
export const INVENTORY = [
  { id: 'cert', name: '재직증명서 발급', source: 'Certificate.gs', status: 'done', where: 'modules/rfp/certificate.js · /api/rfp/certificate', note: '기본 검토용 양식 자동 입력, 회사 자체 양식 표식/샘플 문구 지원, 재열기 검증. 재직 인력의 명부 값 사용. 주민번호 및 주소는 운영 화면에서 입력하지 않음. Drive 저장·링크 공유는 이식하지 않음.' },
  { id: 'docs', name: '입찰행정서류 유효기간', source: 'Documents.gs', status: 'partial', where: 'modules/rfp/documents.js · /api/rfp/documents', note: '만료일 기준 상태 재계산(만료/임박/정상). 시트 읽기·Drive 링크는 DB/Storage 연결(통합 담당) 후.' },
  { id: 'hwpx-analyze', name: 'HWPX 서식 구조 분석·표 분류', source: 'FormAnalyzer.gs', status: 'done', where: 'modules/rfp/hwpx.js · /api/rfp/analyze', note: '인력/실적/미확인 분류, 머리글·라벨형 판정, 개인정보 열 제외. ZIP/XML 안전 검사.' },
  { id: 'hwpx-fill', name: 'HWPX 미리보기·채우기·다운로드', source: 'FormFill.gs', status: 'done', where: 'modules/rfp/hwpx.js · /api/rfp/fill', note: '빈 칸만 채움, 산출물 재열기 검증, 누락 시 다운로드 차단. 한컴 렌더링은 미검증. 인력과 실적은 권한 범위에서 선택.' },
  { id: 'requirements', name: '제출 서식·필수 요건 추출', source: 'FormFill.gs(extractFormIndex_)', status: 'done', where: 'modules/rfp/requirements.js', note: '원문 위치(section·문단)를 붙임. 추론 없음.' },
  { id: 'text', name: 'RFP 본문 추출 HWPX/PDF', source: 'BidBrief.gs · FormFill.gs', status: 'done', where: 'modules/rfp/text.js · /api/rfp/text', note: 'PDF는 텍스트 PDF만(스캔본 OCR 미지원).' },
  { id: 'hwp', name: 'HWP 5 본문 추출', source: 'HwpConversion.html', status: 'done', where: 'modules/rfp/hwp.js · /api/rfp/text', note: '본문 스트림의 텍스트를 추출. 암호·DRM·배포용 파일 제외. 일반 HWP 5.0~5.1은 브라우저에서 rhwp로 HWPX 변환(한컴에서 원본 배치로 열림 확인) 후 자동 채우기에 사용. 채운 결과는 HWPX 또는 PDF로 내려받음.' },
  { id: 'compare', name: '제안요청서 개정 비교', source: 'RfpReview.gs', status: 'done', where: 'modules/rfp/compare.js · /api/rfp/compare', note: '줄 단위 비교. 서식·배치 변경은 포함하지 않음.' },
  { id: 'compare-pdf', name: '버전 비교 PDF 내려받기', source: 'RfpReview.gs', status: 'done', where: 'modules/rfp/comparePdf.js · /api/rfp/compare-pdf', note: 'pdf-lib + Noto Sans KR(@fontsource, OFL). 문서에 쓰인 글자의 조각(한글·라틴·숫자)만 골라 임베드.' },
  { id: 'recommend', name: '수행실적·참여인력 추천', source: 'Recommend.gs', status: 'done', where: 'modules/rfp/recommend.js · /api/rfp/recommend', note: '제목 유사도(Dice)+분야/발주처/최근성, 경력 요건 판정. 승인된 DB 접근 범위에서 조회.' },
  { id: 'org', name: 'AI 조직도 추천', source: 'RfpReview.gs(recommendRfpTeam)', status: 'partial', where: 'modules/rfp/ai.js · /api/rfp/org', note: '규칙 기반 초안은 동작. 외부 AI 호출은 포털에서 비활성화.' },
  { id: 'ppt', name: '제안서 PPT 채우기·구성', source: 'PptFill.gs · PptCompose.gs', status: 'blocked', where: '-', note: 'Google Slides/Drive 템플릿 의존 + AI 호출. PPTX 템플릿·AI 공급자 결정 필요. 미이식.' },
  { id: 'bid', name: '입찰공고 수집·첨부 다운로드', source: 'Bid.gs · BidBrief.gs', status: 'blocked', where: '-', note: '공공데이터 서비스키·스케줄러 필요(비밀·권한 결정). 미이식.' },
  { id: 'proposal-ai', name: 'OpenAI 연결부·일일 상한', source: 'Proposal.gs', status: 'blocked', where: '-', note: '키·비용 정책 확정 전 이식하지 않음.' },
  { id: 'legacy-examples', name: '예시 RFP·문서 샘플', source: 'RfpExamples.gs · SampleExamples.gs', status: 'out', where: 'tests/rfp/fixtures.js', note: '이전 샘플은 이식 대상에서 제외했습니다. 새 합성 문서는 자동 테스트에서 사용합니다.' },
  { id: 'portal-access', name: 'Google 인증·계정 승인·인력·실적', source: 'Access.gs · Menu.gs · 원본 서식', status: 'done', where: '/ · /api/portal', note: '승인과 역할별 DB 접근, XLSM/XLSX 가져오기·XLSX 내려받기, 재직 및 근무형태 관리.' },
  { id: 'company-info', name: '회사 정보·사업자등록증·신용평가 파싱', source: 'Company.gs', status: 'out', where: '-', note: '회사 정보 자동 수집 및 저장은 포털 범위 밖.' },
  { id: 'birthday', name: '생일 안내 발송과 일정 트리거', source: 'Code.gs', status: 'out', where: '-', note: '메일 발송과 예약 작업은 포털 범위 밖.' },
  { id: 'hr-leave-expense', name: '인사·연차·경비·대시보드', source: 'Leave/AnnualLeave/Expense/Dashboard/Company.gs', status: 'out', where: '-', note: '문서/RFP 범위 밖. 연차·휴가·경비 이식은 이번 포털 범위 밖.' },
];
export const STATUS_LABEL = { done: '이식·테스트 완료', partial: '일부 완료', blocked: '외부 결정 필요', out: '범위 밖' };
