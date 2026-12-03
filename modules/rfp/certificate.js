/**
 * 재직증명서 — Certificate.gs 이식. 템플릿 안의 "샘플 문자열"을 발급 대상 값으로 치환한다.
 * 샘플 문자열(과거 실제 인물 정보일 수 있음)은 저장소에 두지 않고 요청마다 사용자가 입력한다.
 * 생년월일·성별은 주민번호 앞 7자리 마스킹 생성에만 쓰고 저장·로그하지 않는다.
 */
import { strFromU8, strToU8, zipSync } from 'fflate';
import { readHwpxArchive } from './hwpx.js';
import { CERTIFICATE_MARKERS } from './certificate-markers.js';

const BLANK_PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC'), c => c.charCodeAt(0));
const SECTION = 'Contents/section0.xml', PRVTEXT = 'Preview/PrvText.txt';
export const CERT_FIELDS = ['name', 'rrn', 'address', 'dept', 'title', 'period', 'sentence', 'issued', 'watermark', 'purpose', 'duty'];
export const CERT_KINDS = Object.freeze({ employment: '재직증명서', career: '경력증명서' });
const RRN_LEFTOVER = /\d{6}\s*-\s*[1-4](?:\d{6}|\*{6})/;
const pad2 = n => String(n).padStart(2, '0');
export function toDate(v) {
  const s = String(v ?? '').trim(); if (!s) return null;
  let m = s.match(/(\d{4})\s*[.\-\/년]\s*(\d{1,2})\s*[.\-\/월]\s*(\d{1,2})/), y, mo, d;
  if (m) [y, mo, d] = [+m[1], +m[2], +m[3]];
  else { const x = s.replace(/\D/g, ''); if (x.length === 8) [y, mo, d] = [+x.slice(0, 4), +x.slice(4, 6), +x.slice(6)]; else if (x.length === 6) { const yy = +x.slice(0, 2); y = yy > new Date().getFullYear() % 100 ? 1900 + yy : 2000 + yy; mo = +x.slice(2, 4); d = +x.slice(4); } else return null; }
  const dt = new Date(Date.UTC(y, mo - 1, d)); return dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d ? dt : null;
}
export const ymdKorean = d => `${d.getUTCFullYear()}년 ${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일`;
export const spaceOut = name => String(name).replace(/\s+/g, '').split('').join(' ');
/** 마스킹된 주민번호 형식 'YYMMDD-N******'. 뒷자리 6자리는 절대 만들지 않는다. */
export function buildRrn(birth, gender, warn) {
  const d = toDate(birth);
  if (!d) { warn.push('생년월일을 해석하지 못해 주민등록번호란을 비웠습니다.'); return ''; }
  const front = pad2(d.getUTCFullYear() % 100) + pad2(d.getUTCMonth() + 1) + pad2(d.getUTCDate());
  const g = String(gender ?? '').replace(/\s+/g, '').toUpperCase(), before2000 = d.getUTCFullYear() < 2000;
  let code = /여|F|W|2|4/.test(g) ? (before2000 ? '2' : '4') : /남|M|1|3/.test(g) ? (before2000 ? '1' : '3') : '';
  if (!code) { warn.push('성별을 해석하지 못해 뒷자리 첫 숫자를 *로 처리했습니다.'); code = '*'; }
  return `${front}-${code}******`;
}
/**
 * 발급 대상 한 명의 문서 값. 명부에 없는 값은 만들어내지 않고 비워 두며 warn에 이유를 남긴다.
 * input: name, dept, title, address, joinDate, leaveDate, birthDate, gender, purpose, duty
 * opts.issuedOn: 'YYYY-MM-DD' 등 발급일(기본 today의 KST 날짜), opts.kind: employment | career
 */
export function buildPerson(input, today = new Date(), { issuedOn, kind = 'employment' } = {}) {
  const warn = [], name = String(input.name || '').trim(); if (!name) throw new Error(`이름이 비어 있어 ${CERT_KINDS[kind] ?? '증명서'}를 만들 수 없습니다.`);
  const hire = toDate(input.joinDate), raw = String(input.joinDate || '').trim();
  if (!hire && raw) warn.push('입사일을 날짜로 해석하지 못해 입력값을 그대로 넣었습니다.');
  const hireText = hire ? ymdKorean(hire) : raw; if (!hireText) warn.push('입사일이 비어 있습니다.');
  const k = new Date(today.getTime() + 9 * 3600_000), given = issuedOn ? toDate(issuedOn) : null;
  if (issuedOn && !given) throw new Error('발급일을 날짜로 해석하지 못했습니다.');
  const iy = given ? given.getUTCFullYear() : k.getUTCFullYear(), im = given ? given.getUTCMonth() + 1 : k.getUTCMonth() + 1, id = given ? given.getUTCDate() : k.getUTCDate();
  let period = `${hireText} ~ ${iy}년 현재`, leaveText = '';
  if (kind === 'career') {
    const left = toDate(input.leaveDate), rawLeft = String(input.leaveDate || '').trim();
    if (!left && rawLeft) warn.push('퇴사일을 날짜로 해석하지 못해 입력값을 그대로 넣었습니다.');
    leaveText = left ? ymdKorean(left) : rawLeft;
    if (hire && left && hire > left) warn.push('퇴사일이 입사일보다 앞섭니다. 날짜를 확인하세요.');
    period = `${hireText} ~ ${leaveText || '현재'}`;
  }
  const sentence = kind === 'career'
    ? '위 사람은 위와 같은 기간 동안 당사에서 근무하였음을 증명합니다.'
    : `상기인은 ${hireText} 당사에 입사하여 현재 재직중에 있음을 증명합니다.`;
  return { kind, name, dept: String(input.dept || '').trim(), title: String(input.title || '').trim(), address: String(input.address || '').trim(),
    purpose: String(input.purpose || '').trim(), duty: String(input.duty || '').trim(),
    rrn: input.birthDate ? buildRrn(input.birthDate, input.gender, warn) : '', hireText, leaveText, period, sentence,
    issuedText: `${iy}년 ${pad2(im)}월 ${pad2(id)}일`, issuedStamp: `${iy}${pad2(im)}${pad2(id)}`, warn };
}
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unesc = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
/** <hp:t>…</hp:t> 조각 단위 정확 일치 치환(태그 손상 방지). */
export function replaceRuns(xml, map) {
  let hit = 0; const keys = new Set();
  const out = xml.replace(/<hp:t>([\s\S]*?)<\/hp:t>/g, (whole, body) => { const key = unesc(body); if (Object.hasOwn(map, key)) { hit++; keys.add(key); return `<hp:t>${esc(map[key])}</hp:t>`; } return whole; });
  return { xml: out, hit, keys };
}
/** 양식 본문의 텍스트 조각 목록(공백만인 조각·태그가 섞인 조각 제외). 설정 화면에서 항목을 연결할 때 쓴다. */
export function listRuns(templateBytes, { fileName = '양식.hwpx', limit = 400 } = {}) {
  const archive = readHwpxArchive(templateBytes, { fileName });
  if (!archive.files.has(SECTION)) throw new Error(`양식에서 ${SECTION}을 찾지 못했습니다.`);
  const counts = new Map();
  for (const m of strFromU8(archive.files.get(SECTION)).matchAll(/<hp:t>([^<]*)<\/hp:t>/g)) {
    const text = unesc(m[1]); if (text.trim()) counts.set(text, (counts.get(text) ?? 0) + 1);
  }
  return [...counts].slice(0, limit).map(([text, count]) => ({ text, count }));
}
/** 조각 목록에서 항목을 짐작한다(제안일 뿐이며 Owner가 확인·수정). 확신할 수 없는 항목은 비워 둔다. */
export function guessMapping(runs) {
  const texts = runs.map(r => r.text), out = {};
  const one = (key, test) => { const hits = texts.filter(test); if (hits.length === 1) out[key] = hits[0]; return hits; };
  one('rrn', t => /^\s*\d{6}\s*-\s*[1-4*]/.test(t));
  one('watermark', t => /비즈폼|서식포탈|bizform/i.test(t));
  const sentence = texts.filter(t => /증명합니다/.test(t) && /(입사|근무)/.test(t)); if (sentence.length === 1) out.sentence = sentence[0];
  const period = texts.filter(t => t.includes('~') && /\d{4}\s*년/.test(t) && t !== out.sentence); if (period.length === 1) out.period = period[0];
  const issued = texts.filter(t => /^\s*\d{4}\s*년\s*\d{1,2}\s*월\s*\d{1,2}\s*일\s*$/.test(t)); if (issued.length) out.issued = issued.at(-1);
  const address = texts.filter(t => /(?:시|도|군|구)\s.*(?:로|길|동|읍|면)\s*\d/.test(t) && t.length >= 10 && t !== out.sentence); if (address.length === 1) out.address = address[0];
  const name = texts.filter(t => /^[가-힣](?: [가-힣]){2,3}$/.test(t) && !/증 명 서|재 직 기 간|경 력 증|생 년 월 일|주 민 등 록|입 사 일|퇴 사 일|근 무 기 간|담 당 업 무/.test(t));
  if (name.length === 1) out.name = name[0];
  return out;
}
/** sample: 템플릿에 들어 있는 원본 문자열들(CERT_FIELDS 키). 비어 있는 키는 치환하지 않는다. */
export function renderCertificate(templateBytes, sample, person, { spaceName = true, fileName = '양식.hwpx' } = {}) {
  if (!sample || typeof sample !== 'object') throw new Error('양식 안의 원본 문자열이 필요합니다.');
  const to = { name: spaceName ? spaceOut(person.name) : person.name, rrn: person.rrn, address: person.address, dept: person.dept, title: person.title, period: person.period,
    sentence: person.sentence ?? `상기인은 ${person.hireText} 당사에 입사하여 현재 재직중에 있음을 증명합니다.`, issued: person.issuedText, watermark: '',
    purpose: person.purpose ?? '', duty: person.duty ?? '' };
  const map = {};
  for (const k of CERT_FIELDS) { const from = sample[k]; if (typeof from === 'string' && from.length) { if (from.length > 500) throw new Error('원본 문자열이 너무 깁니다.'); if (Object.hasOwn(map, from)) throw new Error('서로 다른 항목에는 서로 다른 원본 문구를 입력하세요.'); map[from] = to[k]; } }
  if (!Object.keys(map).length) throw new Error('치환할 원본 문자열을 하나 이상 입력하세요.');
  const archive = readHwpxArchive(templateBytes, { fileName });
  if (!archive.files.has(SECTION)) throw new Error(`양식에서 ${SECTION}을 찾지 못했습니다.`);
  const res = replaceRuns(strFromU8(archive.files.get(SECTION)), map);
  if (!res.hit) throw new Error('양식에서 입력한 원본 문자열을 찾지 못했습니다. 양식의 문구와 정확히 같아야 합니다.');
  if (Object.values(CERTIFICATE_MARKERS).every(marker => Object.hasOwn(map, marker))
      && Object.values(CERTIFICATE_MARKERS).some(marker => !res.keys.has(marker))) {
    throw new Error('양식에서 일부 기본 표식을 찾지 못했습니다. 양식의 각 표식을 확인하세요.');
  }
  const warnings = res.keys.size < Object.keys(map).length
    ? [...person.warn, '일부 샘플 문구를 찾지 못했습니다. 작성한 문서를 확인하세요.']
    : [...person.warn];
  // 양식에 남은 다른 사람의 주민번호 형태 문구(연결하지 않은 샘플)를 알린다.
  const leftovers = [...strFromU8(archive.files.get(SECTION)).matchAll(/<hp:t>([^<]*)<\/hp:t>/g)].map(m => unesc(m[1])).filter(t => !Object.hasOwn(map, t) && RRN_LEFTOVER.test(t));
  if (leftovers.length) warnings.push('양식에 연결하지 않은 주민등록번호 형태의 문구가 남아 있습니다. 설정에서 해당 문구를 연결하세요.');
  archive.files.set(SECTION, strToU8(res.xml));
  // 양식의 미리보기 썸네일에는 샘플 인물(이름·주민번호·주소)이 그대로 찍혀 있으므로 빈 이미지로 바꾼다. 한글은 저장할 때 다시 만든다.
  for (const n of archive.files.keys()) if (/^Preview\/.+\.(png|jpe?g|bmp|gif)$/i.test(n)) archive.files.set(n, BLANK_PNG);
  if (archive.files.has(PRVTEXT)) { let t = strFromU8(archive.files.get(PRVTEXT)); for (const [a, b] of Object.entries(map)) t = t.split(a).join(b); archive.files.set(PRVTEXT, strToU8(t)); }
  const z = {}; for (const n of ['mimetype', ...[...archive.files.keys()].filter(n => n !== 'mimetype')]) z[n] = [archive.files.get(n), { level: n === 'mimetype' ? 0 : 6 }];
  const bytes = zipSync(z);
  const missing = [...res.keys].map(a => map[a]).filter(b => b && !strFromU8(readHwpxArchive(bytes, { fileName }).files.get(SECTION)).includes(esc(b))).length;
  if (missing) throw new Error('산출물 재열기 검증 실패: 치환 값이 문서에 없습니다.');
  return { bytes, fileName: `${CERT_KINDS[person.kind] ?? '재직증명서'}_${person.name.replace(/[^0-9A-Za-z가-힣]/g, '')}_${person.issuedStamp}.hwpx`, replaced: res.hit, warnings };
}
