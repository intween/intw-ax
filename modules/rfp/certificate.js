/**
 * 재직증명서 — Certificate.gs 이식. 템플릿 안의 "샘플 문자열"을 발급 대상 값으로 치환한다.
 * 샘플 문자열(과거 실제 인물 정보일 수 있음)은 저장소에 두지 않고 요청마다 사용자가 입력한다.
 * 생년월일·성별은 주민번호 앞 7자리 마스킹 생성에만 쓰고 저장·로그하지 않는다.
 */
import { strFromU8, strToU8, zipSync } from 'fflate';
import { readHwpxArchive } from './hwpx.js';
import { CERTIFICATE_MARKERS } from './certificate-markers.js';

const SECTION = 'Contents/section0.xml', PRVTEXT = 'Preview/PrvText.txt';
export const CERT_FIELDS = ['name', 'rrn', 'address', 'dept', 'title', 'period', 'sentence', 'issued', 'watermark'];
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
export function buildPerson(input, today = new Date()) {
  const warn = [], name = String(input.name || '').trim(); if (!name) throw new Error('이름이 비어 있어 재직증명서를 만들 수 없습니다.');
  const hire = toDate(input.joinDate), raw = String(input.joinDate || '').trim();
  if (!hire && raw) warn.push('입사일을 날짜로 해석하지 못해 입력값을 그대로 넣었습니다.');
  const hireText = hire ? ymdKorean(hire) : raw; if (!hireText) warn.push('입사일이 비어 있습니다.');
  const k = new Date(today.getTime() + 9 * 3600_000), y = k.getUTCFullYear();
  return { name, dept: String(input.dept || '').trim(), title: String(input.title || '').trim(), address: String(input.address || '').trim(),
    rrn: input.birthDate ? buildRrn(input.birthDate, input.gender, warn) : '', hireText, period: `${hireText} ~ ${y}년 현재`,
    issuedText: `${y}년 ${pad2(k.getUTCMonth() + 1)}월 ${pad2(k.getUTCDate())}일`, issuedStamp: `${y}${pad2(k.getUTCMonth() + 1)}${pad2(k.getUTCDate())}`, warn };
}
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unesc = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
/** <hp:t>…</hp:t> 조각 단위 정확 일치 치환(태그 손상 방지). */
export function replaceRuns(xml, map) {
  let hit = 0; const keys = new Set();
  const out = xml.replace(/<hp:t>([\s\S]*?)<\/hp:t>/g, (whole, body) => { const key = unesc(body); if (Object.hasOwn(map, key)) { hit++; keys.add(key); return `<hp:t>${esc(map[key])}</hp:t>`; } return whole; });
  return { xml: out, hit, keys };
}
/** sample: 템플릿에 들어 있는 원본 문자열들(CERT_FIELDS 키). 비어 있는 키는 치환하지 않는다. */
export function renderCertificate(templateBytes, sample, person, { spaceName = true, fileName = '양식.hwpx' } = {}) {
  if (!sample || typeof sample !== 'object') throw new Error('양식 안의 원본 문자열이 필요합니다.');
  const to = { name: spaceName ? spaceOut(person.name) : person.name, rrn: person.rrn, address: person.address, dept: person.dept, title: person.title, period: person.period,
    sentence: `상기인은 ${person.hireText} 당사에 입사하여 현재 재직중에 있음을 증명합니다.`, issued: person.issuedText, watermark: '' };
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
    : person.warn;
  archive.files.set(SECTION, strToU8(res.xml));
  if (archive.files.has(PRVTEXT)) { let t = strFromU8(archive.files.get(PRVTEXT)); for (const [a, b] of Object.entries(map)) t = t.split(a).join(b); archive.files.set(PRVTEXT, strToU8(t)); }
  const z = {}; for (const n of ['mimetype', ...[...archive.files.keys()].filter(n => n !== 'mimetype')]) z[n] = [archive.files.get(n), { level: n === 'mimetype' ? 0 : 6 }];
  const bytes = zipSync(z);
  const missing = [...res.keys].map(a => map[a]).filter(b => b && !strFromU8(readHwpxArchive(bytes, { fileName }).files.get(SECTION)).includes(esc(b))).length;
  if (missing) throw new Error('산출물 재열기 검증 실패: 치환 값이 문서에 없습니다.');
  return { bytes, fileName: `재직증명서_${person.name.replace(/[^0-9A-Za-z가-힣]/g, '')}_${person.issuedStamp}.hwpx`, replaced: res.hit, warnings };
}
