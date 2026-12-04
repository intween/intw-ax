/** 실적·인력 추천 — Recommend.gs 이식. 입력 자료는 호출자가 권한 범위 안에서 전달한다(시트/Drive 접근 없음). */
const TOP_N = 20, MIN_SCORE = 8, FIELD_BONUS = 10, ORG_BONUS = 8, RECENCY_BONUS = 6, RECENCY_SPAN = 8;
const NOISE = ['용역','사업','운영','대행','위탁','구매','계약','공고','입찰','제안','지원','관련','기획','실시','추진','수행','선정','업체','제작','물품','및','등','에','대한','위한','통한'];
export const FIELD_KEYWORDS = {
  '행사 기획·운영': ['박람회','컨퍼런스','콘퍼런스','포럼','개막식','시상식','페스티벌','축제','전시','행사','세미나','워크숍','국제회의','mice','경진대회','공모전','데모데이','설명회','발표회'],
  '스타트업 지원': ['창업','스타트업','액셀러레이팅','보육','크라우드펀딩','투자연계','투자유치','ir','사업화','판로','기업지원','스케일업','오픈이노베이션','벤처'],
  '교육': ['교육','연수','아카데미','커리큘럼','강의','특강','양성','역량강화','진로','체험','캠프','멘토링'],
  '홍보/마케팅': ['홍보','마케팅','캠페인','광고','영상','콘텐츠','sns','미디어','브랜딩'],
  'IT 플랫폼 운영': ['플랫폼','시스템','웹사이트','홈페이지','온라인채널','앱','데이터','디지털','고도화'],
  '지역 브랜딩/상권활성화': ['상권','전통시장','골목','소상공인','도시재생','지역활성화','관광','마을','점포'],
};
export function normTitle(s) {
  let t = String(s ?? '').toLowerCase().replace(/20\d{2}\s*년?도?/g, ' ').replace(/제?\s*\d+\s*[회차]/g, ' ').replace(/[^0-9a-z가-힣]+/g, ' ');
  for (const w of NOISE) t = t.split(w).join(' ');
  return t.replace(/\s+/g, '');
}
export function bigrams(s) { const set = new Set(); for (let i = 0; i + 2 <= s.length; i++) set.add(s.substr(i, 2)); return set; }
export function diceSim(a, b) {
  if (!a.size || !b.size) return 0;
  let c = 0; for (const g of a) if (b.has(g)) c++;
  return 2 * c / (a.size + b.size);
}
export function titleOverlaps(bidName, taskName) {
  const q = String(bidName || '').toLowerCase().replace(/\s+/g, ' '), d = String(taskName || '').toLowerCase(), found = [];
  for (let len = Math.min(12, q.length); len >= 2; len--) for (let i = 0; i + len <= q.length; i++) {
    const sub = q.substr(i, len).trim();
    if (sub.length < 2 || /^\d+$/.test(sub) || NOISE.includes(sub) || !d.includes(sub) || found.some(f => f.includes(sub))) continue;
    found.push(sub); if (found.length >= 3) return found;
  }
  return found;
}
export function decideField(text) {
  const hay = String(text || '').toLowerCase();
  let best = '', bestScore = 0, bestHits = [];
  for (const [field, kws] of Object.entries(FIELD_KEYWORDS)) {
    let score = 0; const hits = [];
    kws.forEach((kw, i) => { if (hay.includes(kw)) { score += Math.max(1, kws.length - i); hits.push(kw); } });
    if (score > bestScore) { best = field; bestScore = score; bestHits = hits; }
  }
  return { field: best, hits: bestHits };
}
/** 종료일(YYYY-MM-DD 또는 기간 글의 마지막 날짜). 없으면 null. */
function endDateOf(r) {
  const parse = v => { const m = /(\d{4})\s*[.\-/년]\s*(\d{1,2})(?:\s*[.\-/월]\s*(\d{1,2}))?/.exec(String(v ?? '')); return m ? (m[3] ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(Number(m[1]), Number(m[2]), 0)) : null; };
  const direct = parse(r.endDate);
  if (direct) return direct;
  const all = [...String(r.period ?? '').matchAll(/\d{4}\s*[.\-/년]\s*\d{1,2}(?:\s*[.\-/월]\s*\d{1,2})?/g)];
  return all.length >= 2 ? parse(all.at(-1)[0]) : null;
}
const yearsIn = s => new Set(String(s ?? '').match(/20\d{2}/g) || []);
/** 이 제안요청서 자체의 사업(현재 계약)과 같은 사업인가: 연도가 다르면 다른 사업, 같거나 없으면 제목 유사도 0.8 이상. */
export function sameProject(recordTitle, projectName, recordYear, now = new Date()) {
  const a = normTitle(recordTitle), b = normTitle(projectName);
  if (!a || !b) return false;
  if (Math.min(a.length, b.length) < 6) return a === b && String(recordTitle).replace(/\s/g, '') === String(projectName).replace(/\s/g, '');
  const ya = yearsIn(`${recordTitle} ${recordYear ?? ''}`), yb = yearsIn(projectName);
  if (ya.size && yb.size && ![...ya].some(y => yb.has(y))) return false;
  // 제안요청서 이름에 연도가 없으면 올해(또는 연도 미기재) 실적만 '현재 사업'으로 본다. 작년의 같은 이름 사업은 과거 실적이다.
  if (!yb.size && ya.size && ![...ya].some(y => Number(y) >= now.getFullYear())) return false;
  return a === b || diceSim(bigrams(a), bigrams(b)) >= 0.8;
}
/**
 * 완료된 실적이 아니면 제외 이유를 돌려준다(없으면 null): 종료일이 오늘 이후, 제목에 '진행중', 이 제안요청서 자체 사업.
 * ownNames: 제안요청서 사업명 후보들(파일 제목·공고명).
 */
export function excludeReason(r, { now = new Date(), ownNames = [] } = {}) {
  if (/[(\[（]\s*진행\s*중\s*[)\]）]|진행\s*중\s*$/.test(String(r?.taskName ?? '').trim())) return '진행 중 — 제외';
  const end = endDateOf(r || {});
  if (end && end.getTime() > now.getTime()) return '진행 중 — 제외';
  if (ownNames.some(n => n && sameProject(r?.taskName, n, r?.year, now))) return '이번 제안요청서의 현재 사업 — 제외';
  return null;
}
export const normalizeOrg = org => String(org ?? '').replace(/\(재\)|\(사\)|\(주\)|재단법인|사단법인|주식회사|특수법인/g, '').replace(/\s+/g, '').trim();

/** 공고명과 실적 제목만 비교한다(본문의 일반 문구가 근거로 잡히는 문제를 피한다). performances: [{id,taskName,client,year,field}] */
export function matchPerformances(bid, performances, { now = new Date(), ownNames = [] } = {}) {
  const decision = decideField(bid.name);
  const q = bigrams(normTitle(bid.name)), year = now.getFullYear();
  const orgs = [bid.demandOrg, bid.noticeOrg].map(normalizeOrg).filter(Boolean);
  const scored = [];
  for (const r of Array.isArray(performances) ? performances : []) {
    if (!r?.taskName || excludeReason(r, { now, ownNames })) continue;
    const sim = diceSim(q, bigrams(normTitle(r.taskName)));
    let score = sim * 100; if (score < 1) continue;
    const sameField = !!decision.field && r.field === decision.field; if (sameField) score += FIELD_BONUS;
    const sameOrg = orgs.length > 0 && orgs.includes(normalizeOrg(r.client || r.issuer || r.org)); if (sameOrg) score += ORG_BONUS;
    const y = Number(r.year); if (y && year - y >= 0) score += RECENCY_BONUS * Math.max(0, (RECENCY_SPAN - (year - y)) / RECENCY_SPAN);
    if (score < MIN_SCORE) continue;
    const hits = titleOverlaps(bid.name, r.taskName), recent = !!y && year - y >= 0 && year - y <= 3;
    const reasons = [
      hits.length ? `사업명과 겹치는 표현: ${hits.map(h => `‘${h}’`).join(', ')}` : sim >= 0.15 ? `제목 유사도 ${Math.round(sim * 100)}%` : '',
      sameField ? `같은 분야(${decision.field})` : '',
      sameOrg ? '같은 발주처(수요기관)' : '',
      recent ? `최근 수행(${y}년)` : '',
    ].filter(Boolean);
    scored.push({ id: r.id ?? null, taskName: r.taskName, year: r.year ?? null, field: r.field ?? '', scorePct: Math.min(100, Math.round(score)), titleSim: Math.round(sim * 100), sameField, sameOrg, hits, reasons });
  }
  scored.sort((a, b) => b.scorePct - a.scorePct || (Number(b.year) || 0) - (Number(a.year) || 0));
  const seen = new Set(), out = [];
  for (const s of scored) { const k = `${s.taskName.replace(/\s+/g, '')}|${s.year}`; if (seen.has(k)) continue; seen.add(k); out.push(s); if (out.length >= TOP_N) break; }
  return { field: decision, matches: out };
}

export function careerMonths(text) {
  const s = String(text ?? ''), y = s.match(/(\d+)\s*년/), m = s.match(/(\d+)\s*개?월/);
  if (!y && !m) return null;
  const months = (y ? +y[1] * 12 : 0) + (m ? +m[1] : 0);
  return months > 720 ? null : months;
}
export function extractCareerRequirement(text) {
  if (!text) return null;
  for (const re of [/(?:경력|실무경력|동종업계)[^\n]{0,20}?(\d+)\s*년\s*이상/, /(\d+)\s*년\s*이상[^\n]{0,10}?경력/]) {
    const m = String(text).match(re); if (m) return { years: +m[1], text: m[0].replace(/\s+/g, ' ').trim() };
  }
  return null;
}
function personReasons(s, months, requirement, meets) {
  const span = months === null ? '' : `${Math.floor(months / 12)}년${months % 12 ? ` ${months % 12}개월` : ''}`;
  const kind = s.careerVerified === false ? '명부 재직기간' : '확인된 경력';
  const out = [];
  if (span) out.push(`${kind} ${span}${requirement ? (meets ? ` — 요구 ${requirement.years}년 이상 충족` : ` — 요구 ${requirement.years}년 이상에 못 미치거나 해당 분야 경력 확인 필요`) : ''}`);
  else out.push('경력 기간을 확인하지 못해 순서가 뒤입니다(제출 전 확인 필요)');
  if (s.position) out.push(`직위 ${s.position}`);
  return out;
}
/** staff: [{id,name,department,position,career,employed}] — 재직자만, 경력 긴 순. 경력 미확인은 맨 뒤·충족 아님. */
export function recommendPeople(briefText, staff) {
  const requirement = extractCareerRequirement(briefText), min = requirement ? requirement.years * 12 : 0;
  const people = (Array.isArray(staff) ? staff : []).filter(s => s?.employed !== false).map(s => {
    const months = careerMonths(s.career);
    const meets = s.careerVerified !== false && months !== null && months >= min;
    return { id: s.id ?? null, name: s.name, department: s.department, position: s.position, career: s.career, careerVerified: s.careerVerified, months, meets, reasons: personReasons(s, months, requirement, meets) };
  }).sort((a, b) => (a.months === null) - (b.months === null) || (b.months ?? 0) - (a.months ?? 0));
  return { requirement, people };
}
/** 파일명/본문/공고명에서 분야·유사 실적·인력을 한 번에 추천(getRfpRecommendations). */
export function recommendForRfp({ name, body, bidTitle, performances, staff, now }) {
  const text = String(body || '').slice(0, 20000);
  const headings = text.split(/\n|\s{2,}/).slice(0, 6).join(' ').slice(0, 120);
  const title = String(name || '').replace(/\.(hwp|hwpx|pdf)$/i, '').replace(/제안\s*요청서/g, ' ').trim();
  const topic = [title, String(bidTitle || '').slice(0, 150), headings].filter(Boolean).join(' ');
  const ownNames = [title, bidTitle].map(v => String(v || '').trim()).filter(Boolean);
  const perf = matchPerformances({ name: topic }, performances, { now, ownNames });
  const excluded = (Array.isArray(performances) ? performances : []).map(r => ({ id: r?.id ?? null, reason: r?.taskName ? excludeReason(r, { now, ownNames }) : null })).filter(x => x.reason);
  return { field: perf.field, matches: perf.matches, excluded, ...recommendPeople(text, staff) };
}
