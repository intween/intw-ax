// 의견 보내기: 화면·서버가 함께 쓰는 이름표와 규칙(네트워크·DB 없음).

export const FEEDBACK_KINDS = [['idea', '아이디어'], ['bug', '불편·오류'], ['question', '질문'], ['praise', '좋았어요']];
export const KIND_LABEL = Object.fromEntries(FEEDBACK_KINDS);
export const FEEDBACK_STATUS = [['new', '새 의견'], ['read', '확인함'], ['done', '처리 완료']];
export const STATUS_LABEL = Object.fromEntries(FEEDBACK_STATUS);
export const MAX_MESSAGE = 2000;
export const SHOT_MAX_BYTES = 1.5 * 1024 * 1024;
export const SHOT_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

// 자동 개선 상태. 관리자 화면(label)과 직원 화면(user, 'Claude' 낱말 없이)에 쓴다.
export const AUTO_STATUS = {
  none: { label: '—', user: '', tone: '' },
  queued: { label: '대기', user: '자동 개선 대기 중', tone: 'amber' },
  running: { label: '분석 중', user: '자동 개선 진행 중', tone: 'blue' },
  answered: { label: 'PR 만드는 중', user: '자동 개선 진행 중', tone: 'blue' },
  pr_running: { label: 'PR 만드는 중', user: '자동 개선 진행 중', tone: 'blue' },
  proposed: { label: '수정안 준비', user: '수정안 준비됨 · 관리자 검토 중', tone: 'blue' },
  pr_open: { label: 'PR 열림', user: '수정안 준비됨 · 관리자 검토 중', tone: 'blue' },
  applied: { label: '반영됨', user: '수정이 반영됐어요', tone: 'green' },
  failed: { label: '실패', user: '관리자가 직접 확인해요', tone: 'red' },
  no_key: { label: '키 없음', user: '관리자가 직접 확인해요', tone: '' },
  limited: { label: '한도 초과', user: '관리자가 직접 확인해요', tone: '' },
  stalled: { label: '멈춤', user: '관리자가 직접 확인해요', tone: 'red' },
};
// 분석이 5분 넘게 끝나지 않으면(실행이 끊김) '멈춤'으로 본다.
export function autoStatus(row, now = Date.now()) {
  const code = row?.claude_status || 'none';
  if ((code === 'running' || code === 'pr_running') && row.claude_updated_at && now - Date.parse(row.claude_updated_at) > 5 * 60 * 1000) return 'stalled';
  return code;
}
export const autoBusy = code => code === 'queued' || code === 'running' || code === 'answered' || code === 'pr_running';

// 지금 보고 있는 화면: 주소 + 화면 제목.
export function pageLabel(pathname, search, heading) {
  const title = String(heading || '').trim().replace(/\s+/g, ' ').slice(0, 60);
  return (String(pathname || '/') + String(search || '') + (title ? ' · ' + title : '')).slice(0, 200);
}

// 연동 키 화면의 항목 설명.
export const KEY_FIELDS = [
  { name: 'anthropic_api_key', label: 'Anthropic API 키', secret: true, placeholder: 'sk-ant-…', help: 'console.anthropic.com › API Keys 에서 만든 키. 긴급 의견을 Claude가 분석할 때 씁니다.' },
  { name: 'github_token', label: 'GitHub 토큰', secret: true, placeholder: 'github_pat_… 또는 ghp_…', help: '저장소에 Contents·Pull requests 쓰기 권한이 있는 토큰. 수정안을 초안 PR로 올립니다. 없으면 수정안만 저장해요.' },
  { name: 'github_repo', label: 'GitHub 저장소', placeholder: 'khkimintw/intw-ax', help: '수정안을 올릴 저장소(소유자/이름). 이 저장소 main에 병합되면 Vercel이 배포합니다.' },
  { name: 'github_branch', label: '기준 브랜치', placeholder: 'main', help: 'PR이 들어갈 브랜치.' },
  { name: 'claude_model', label: 'Claude 모델', options: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'], help: '정확도는 Opus, 속도는 Sonnet·Haiku.' },
  { name: 'claude_effort', label: '분석 깊이', options: ['low', 'medium', 'high'], optionLabels: { low: '빠르게(low)', medium: '보통(medium)', high: '깊게(high)' }, help: '실행 한 번은 약 2분까지라, 깊게 하면 시간 초과가 날 수 있어요.' },
  { name: 'send_screenshot', label: '캡처 이미지도 보내기', options: ['off', 'on'], optionLabels: { off: '보내지 않음', on: '보냄' }, help: '캡처에 직원 개인정보가 보일 수 있어 기본은 보내지 않아요. 의견 글의 이메일·전화번호는 자동으로 가립니다.' },
  { name: 'urgent_daily_limit', label: '1인 하루 긴급 한도', placeholder: '5', help: '한 사람이 하루에 자동 개선을 맡길 수 있는 횟수(0~50). 관리자가 다시 맡기는 건 세지 않아요.' },
];
