export const sender = 'INTWEEN Atlas <notifications@notify.intw.co.kr>';
export const replyTo = 'sasurae@intw.co.kr';
export const mailTypes = ['재직증명서', '경력증명서'];
export const maxCertificateRows = 10;
export const maxCertificateBytes = 3 * 1024 * 1024;
export const maxSubject = 150, maxBody = 4000;

const sign = '\n\n문의 사항이나 정정 요청은 이 메일에 회신해 주세요.\n감사합니다.\n\n인트윈 기획실 드림';

/**
 * 메일 본문 템플릿. {이름}·{서류}·{용도}·{발급일}은 받는 사람마다 자동으로 바뀐다.
 * kinds가 있으면 그 서류일 때만 보인다. Owner는 고른 템플릿을 그대로 고쳐서 보낸다.
 */
export const mailTemplates = [
  { id: 'basic', label: '기본 전달', subject: '[인트윈] {서류} 전달드립니다',
    body: '안녕하세요, {이름}님.\n인트윈 기획실입니다.\n\n요청하신 {서류}를 첨부해 드립니다.\n성명, 발급일({발급일}), 기재 내용을 확인해 주세요.' + sign },
  { id: 'submit', label: '기관 제출용', subject: '[인트윈] {용도} 제출용 {서류}',
    body: '안녕하세요, {이름}님.\n인트윈 기획실입니다.\n\n{용도} 제출용으로 요청하신 {서류}를 첨부해 드립니다.\n제출처에서 직인이 찍힌 원본을 따로 요구하면 이 메일로 회신해 주세요. 원본을 준비해 드리겠습니다.' + sign },
  { id: 'bid', label: '입찰·제안 참여인력 증빙', subject: '[인트윈] 제안 참여인력 증빙용 {서류}',
    body: '안녕하세요, {이름}님.\n인트윈 기획실입니다.\n\n입찰·제안서 참여인력 증빙에 쓸 {서류}를 첨부합니다.\n재직기간과 직위가 맞는지 확인해 주시고, 고칠 내용이 있으면 오늘 중으로 회신 부탁드립니다.' + sign },
  { id: 'retired', label: '퇴사자 경력증명', kinds: ['경력증명서'], subject: '[인트윈] 경력증명서 전달드립니다',
    body: '안녕하세요, {이름}님.\n인트윈 기획실입니다.\n\n요청하신 경력증명서를 첨부해 드립니다.\n근무기간과 담당업무를 확인해 주세요. 앞으로 하시는 일 모두 잘되시길 바랍니다.' + sign },
  { id: 'reissue', label: '정정·재발급', subject: '[인트윈] {서류} 재발급본 전달드립니다',
    body: '안녕하세요, {이름}님.\n인트윈 기획실입니다.\n\n말씀하신 내용을 반영해 {서류}를 다시 발급했습니다.\n이전에 받으신 파일 대신 첨부한 파일을 사용해 주세요.' + sign },
];
export const templatesFor = kind => mailTemplates.filter(t => !t.kinds || t.kinds.includes(kind));

const fallback = { 이름: '담당자', 서류: '증명서', 용도: '제출처', 발급일: '발급일' };
export const fillMail = (text, vars = {}) => String(text).replace(/\{(이름|서류|용도|발급일)\}/g, (_, k) => String(vars[k] || '').trim() || fallback[k]);
export const koreanDate = iso => /^\d{4}-\d{2}-\d{2}$/.test(iso || '') ? `${iso.slice(0, 4)}. ${iso.slice(5, 7)}. ${iso.slice(8, 10)}.` : (iso || '');

/** 받는 사람 한 명에게 보낼 제목·본문. */
export function certificateMessage({ subject, body }, vars) {
  return { subject: fillMail(subject, vars).replace(/\s+/g, ' ').trim().slice(0, 200), text: fillMail(body, vars) };
}
