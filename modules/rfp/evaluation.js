/**
 * 제안요청서의 '평가기준'(수행실적 배점)을 읽고, 점수가 가장 높아지도록 우리 실적을 고른다.
 * 순수 함수만 둔다(브라우저에서도 체크를 바꿀 때마다 같은 계산을 다시 한다). 외부 호출 없음.
 *
 * 평가요소(criterion): { id, label, kind: 'count'|'amount'|'clientType'|'period', max, tiers:[{min, score, text}],
 *   unit, cumulative, windowYears, clientType: 'public'|'private'|null, requireSimilar, raw }
 * 후보 실적(candidate): { id, taskName, year, client, amount(원|null), similar, sim(0~100), field, isPublic(true|false|null) }
 */
import { excludeReason, matchPerformances, normalizeOrg } from './recommend.js';

const WON = { 억원: 1e8, 억: 1e8, 천만원: 1e7, 백만원: 1e6, 만원: 1e4, 원: 1 };
const COUNT_UNITS = new Set(['건', '개', '회']);
const PERIOD_UNITS = new Set(['개월', '년']);
const START = /(?:유사|동종)\s*(?:사업|용역|과업|행사)?[^\n]{0,15}?실적|수행\s*실적|사업\s*수행\s*(?:경험|실적)|수행\s*경험|발주처\s*(?:유형|구분)|공공\s*기관\s*(?:실적|발주|사업)|(?:유사|동종)\s*(?:사업|용역|과업|행사)\s*(?:건수|금액|수행)/;
const STOP = /^[\s○◦·ㆍ■□▶▷▪\-\d.)]*(?:제안서|평가\s*항목|합\s*계|소\s*계|가격|입찰)/;
const TIER_FWD = /(\d+(?:[.,]\d+)*)\s*(억원|억|천만원|백만원|만원|원|건|개|회|개월|년)\s*(이상|초과|이하|미만)?\s*[:：\-~]?\s*[(（]?\s*(\d+(?:\.\d+)?)\s*점/g;
const TIER_REV = /(\d+(?:\.\d+)?)\s*점\s*[(（:]\s*(\d+(?:[.,]\d+)*)\s*(억원|억|천만원|백만원|만원|원|건|개|회|개월|년)\s*(이상|초과|이하|미만)?/g;
const num = value => Number(String(value).replace(/,/g, ''));
const clean = text => String(text || '').replace(/^[\s○◦·ㆍ■□▶▷▪\-\d.)]+/, '').replace(/\s+/g, ' ').trim();
const won = (value, unit) => num(value) * (WON[unit] || 1);

/** 원 금액을 '1.25억원'·'3,500만원'처럼 읽기 쉽게. */
export function wonText(value) {
  if (!Number.isFinite(value)) return '금액 미기재';
  if (value >= 1e8) return `${Math.round(value / 1e6) / 100}억원`;
  if (value >= 1e4) return `${Math.round(value / 1e4).toLocaleString('en-US')}만원`;
  return `${value.toLocaleString('en-US')}원`;
}
const tierText = (tier, unit) => `${unit === 'amount' ? wonText(tier.min) : `${tier.min}${tier.unitText || '건'}`} 이상 ${tier.score}점`;

function tiersOf(window) {
  const found = [];
  for (const m of window.matchAll(TIER_FWD)) found.push({ value: m[1], unit: m[2], qualifier: m[3] || '', score: Number(m[4]), at: m.index });
  for (const m of window.matchAll(TIER_REV)) found.push({ value: m[2], unit: m[3], qualifier: m[4] || '', score: Number(m[1]), at: m.index });
  // 같은 줄의 '이하·미만' 구간은 올라가는 사다리가 아니므로 뺀다.
  return found.filter(t => t.qualifier !== '이하' && t.qualifier !== '미만');
}
const dedupeTiers = list => {
  const seen = new Map();
  for (const t of list) { const key = t.min; if (!seen.has(key) || seen.get(key).score < t.score) seen.set(key, t); }
  return [...seen.values()].sort((a, b) => a.min - b.min);
};

/** 한 구간(window)의 글에서 평가요소 0~3개를 만든다. */
function criteriaFromWindow(label, windowText, index) {
  const raw = windowText;
  if (!/점/.test(raw)) return [];
  const tiers = tiersOf(raw);
  const maxMatch = /배점\s*[:：]?\s*(\d+(?:\.\d+)?)/.exec(raw);
  const windowYears = Number(/최근\s*(\d+)\s*년/.exec(raw)?.[1]) || null;
  const requireSimilar = !/(?:전체|모든)\s*(?:수행\s*)?실적/.test(raw);
  const cumulative = /합계|누적|합산|총\s*계약|총액/.test(raw);
  const clientType = /공공\s*기관/.test(raw) && !/민간/.test(raw) ? 'public' : null;
  const base = { label, windowYears, requireSimilar, cumulative, clientType, raw: raw.slice(0, 400) };
  const out = [];
  const amountTiers = dedupeTiers(tiers.filter(t => WON[t.unit]).map(t => ({ min: won(t.value, t.unit), score: t.score })));
  const countTiers = dedupeTiers(tiers.filter(t => COUNT_UNITS.has(t.unit)).map(t => ({ min: num(t.value), score: t.score, unitText: t.unit })));
  const periodTiers = dedupeTiers(tiers.filter(t => PERIOD_UNITS.has(t.unit)).map(t => ({ min: t.unit === '년' ? num(t.value) * 12 : num(t.value), score: t.score })));
  const both = (amountTiers.length > 0) + (countTiers.length > 0) > 1;
  const add = (kind, list, suffix) => out.push({ ...base, id: `c${index}${suffix}`, label: both ? `${label} (${suffix === 'a' ? '금액' : '건수'})` : label, kind, tiers: list, max: Math.max(...list.map(t => t.score)) });
  if (countTiers.length) add('count', countTiers, 'n');
  if (amountTiers.length) add('amount', amountTiers, 'a');
  if (periodTiers.length && !out.length) add('period', periodTiers, 'p');
  if (out.length) {
    const explicit = maxMatch ? Number(maxMatch[1]) : null;
    if (explicit && out.length === 1 && explicit >= out[0].max) out[0].max = explicit;
    return out;
  }
  // 사다리가 없는 항목: 발주처 유형별 점수, 아니면 배점만 있는 항목.
  const pub = /공공\s*기관[^\d점]{0,14}(\d+(?:\.\d+)?)\s*점/.exec(raw), pri = /민간[^\d점]{0,14}(\d+(?:\.\d+)?)\s*점/.exec(raw);
  if (pub || pri) {
    const scores = { public: pub ? Number(pub[1]) : 0, private: pri ? Number(pri[1]) : 0 };
    return [{ ...base, id: `c${index}t`, kind: 'clientType', clientType: null, tiers: [], scores, max: Math.max(scores.public, scores.private) }];
  }
  const max = maxMatch ? Number(maxMatch[1]) : Math.max(0, ...[...raw.matchAll(/(\d+(?:\.\d+)?)\s*점/g)].map(m => Number(m[1])));
  if (!(max > 0)) return [];
  const kind = /금액|규모|사업비|계약금액/.test(raw) ? 'amount' : /발주처/.test(raw) ? 'clientType' : 'count';
  return [{ ...base, id: `c${index}x`, kind, tiers: [], scores: kind === 'clientType' ? { public: max, private: max } : undefined, max }];
}

/**
 * 제안요청서 본문에서 수행실적 평가요소를 찾는다. 못 찾으면 criteria가 빈 배열이다(그때는 유사도 순으로만 고른다).
 * other: 실적과 무관한 평가항목('항목 N점')을 참고용으로 보여 준다.
 */
export function parseEvaluation(text) {
  const lines = String(text || '').split('\n').map(l => l.trim()).filter(Boolean);
  const criteria = [], seen = new Set();
  for (let i = 0; i < lines.length; i++) {
    if (!START.test(lines[i]) || lines[i].length > 140) continue;
    const parts = [lines[i]];
    for (let j = i + 1; j < lines.length && j <= i + 6; j++) {
      if ((START.test(lines[j]) && lines[j].length <= 140) || STOP.test(lines[j])) break;
      parts.push(lines[j]);
    }
    const label = clean(lines[i]).slice(0, 44);
    for (const c of criteriaFromWindow(label, parts.join(' '), criteria.length + 1)) {
      const key = `${c.kind}|${c.label}|${c.max}`;
      if (seen.has(key)) continue;
      seen.add(key); criteria.push(c);
    }
  }
  const total = /(?:합계|총\s*점|총\s*배점)\s*[:：]?\s*(\d{2,3})\s*점/.exec(lines.join(' '));
  const other = [];
  const used = new Set(criteria.map(c => c.label));
  for (const line of lines) {
    const m = /^[\s○◦·ㆍ■□▶▷▪\-\d.)]*([가-힣A-Za-z][가-힣A-Za-z/·\s]{1,28}?)\s*[:：]?\s*(\d{1,3})\s*점$/.exec(line);
    if (!m || /합계|총|계$|가격|배점/.test(m[1]) || used.has(clean(m[1])) || START.test(line)) continue;
    if (other.length < 15 && !other.some(o => o.label === clean(m[1]))) other.push({ label: clean(m[1]), max: Number(m[2]) });
  }
  return { found: criteria.length > 0, criteria, other, totalPoints: total ? Number(total[1]) : null };
}

const PUBLIC_ORG = /진흥원|공단|공사|재단|연구원|센터|협회|위원회|교육청|시청|도청|군청|구청|특별시|광역시|특별자치|정부|공공|청$|부$|처$|원$|대학교|대학|조합|협의회|기관/;
const PRIVATE_ORG = /주식회사|\(주\)|㈜|\(유\)|유한회사|\(합\)/;
/** 발주처 이름으로 공공기관 여부를 추정한다(명부에 유형이 없어서). 판단이 안 되면 null. */
export function looksPublic(name) {
  const n = String(name || '').trim();
  if (!n) return null;
  if (PRIVATE_ORG.test(n) && !/공공|진흥원|공단|공사/.test(n)) return false;
  return PUBLIC_ORG.test(normalizeOrg(n)) ? true : null;
}

/** 내 실적 전체를 평가용 후보로 바꾼다. topic은 사업명·본문 머리말. */
export function buildCandidates(performances, topic, { now = new Date(), amountOf = r => r.amount, ownNames = [] } = {}) {
  const { matches, field } = matchPerformances({ name: topic }, performances, { now, ownNames });
  const byId = new Map(matches.map(m => [m.id, m]));
  return {
    field: field.field,
    candidates: (Array.isArray(performances) ? performances : []).filter(r => r?.taskName).map(r => {
      const m = byId.get(r.id ?? null), client = r.client || r.issuer || r.org || '';
      const raw = amountOf(r), amount = typeof raw === 'number' ? raw : parseWon(raw);
      const sim = m ? m.titleSim : 0;
      return {
        id: r.id, taskName: r.taskName, year: r.year ? Number(r.year) || null : null, client, amount,
        sim, score: m ? m.scorePct : 0, similar: !!m && (m.scorePct >= 20 || m.sameField), field: r.field || '',
        isPublic: looksPublic(client), reasons: m?.reasons || [], excluded: excludeReason(r, { now, ownNames }) || undefined,
      };
    }),
  };
}
function parseWon(raw) {
  const t = String(raw ?? '');
  if (!t.trim() || /[억만천]/.test(t.replace(/원$/, ''))) return null;
  const mid = t.indexOf('중'), m = /^\s*(\d[\d,]*(?:\.\d+)?)\s*원?\s*$/.exec((mid >= 0 ? t.slice(mid + 1) : t).replace(/\([^)]*\)/g, ''));
  const n = m ? Number(m[1].replace(/,/g, '')) : NaN;
  return Number.isFinite(n) && n < 1e15 ? n : null;
}

export const eligibleFor = (c, cand, now = new Date()) => eligible(c, cand, now);
const eligible = (c, cand, now) => {
  if (cand.excluded) return false;
  if (c.requireSimilar && !cand.similar) return false;
  if (c.windowYears && (!cand.year || now.getFullYear() - cand.year > c.windowYears)) return false;
  if (c.clientType === 'public' && cand.isPublic !== true) return false;
  if (c.clientType === 'private' && cand.isPublic !== false) return false;
  return true;
};
const tierFor = (tiers, value) => tiers.filter(t => value >= t.min).at(-1) || null;

/** 고른 실적(selectedIds)으로 받을 점수를 평가요소별로 계산한다. */
export function scoreSelection(criteria, candidates, selectedIds, { now = new Date() } = {}) {
  const picked = new Set(selectedIds);
  const chosen = candidates.filter(c => picked.has(c.id));
  const per = (criteria || []).map(c => {
    const matched = chosen.filter(cand => eligible(c, cand, now));
    let score = 0, value = 0, tier = null, note = '';
    if (c.kind === 'count') {
      value = matched.length; tier = tierFor(c.tiers, value);
      score = tier ? tier.score : c.tiers.length ? 0 : (value ? c.max : 0);
      note = `${value}건 인정${tier ? ` → ${tierText(tier, 'count')}` : ''}`;
    } else if (c.kind === 'amount') {
      const amounts = matched.map(m => m.amount).filter(Number.isFinite);
      value = c.cumulative ? amounts.reduce((a, b) => a + b, 0) : Math.max(0, ...amounts);
      tier = tierFor(c.tiers, value);
      score = tier ? tier.score : c.tiers.length ? 0 : (value ? c.max : 0);
      note = `${c.cumulative ? '합계' : '최대'} ${wonText(value)}${tier ? ` → ${tierText(tier, 'amount')}` : ''}`;
    } else if (c.kind === 'clientType') {
      const pub = matched.some(m => m.isPublic === true), pri = matched.some(m => m.isPublic === false);
      score = Math.max(pub ? c.scores?.public ?? 0 : 0, pri ? c.scores?.private ?? 0 : 0);
      note = pub ? '공공기관 실적 포함' : pri ? '민간 실적만 포함' : '발주처 유형 확인 필요';
    } else {
      value = Math.max(0, ...matched.map(m => m.months || 0)); tier = tierFor(c.tiers, value);
      score = tier ? tier.score : 0; note = tier ? `${value}개월` : '기간 정보 없음';
    }
    const next = (c.tiers || []).find(t => t.min > value);
    const gap = next && score < c.max ? `다음 구간(${tierText(next, c.kind)})까지 ${c.kind === 'amount' ? `${wonText(next.min - value)} 부족` : `${next.min - value}건 부족`}` : '';
    return { id: c.id, label: c.label, max: c.max, score: Math.min(score, c.max), value, note, gap, matchedIds: matched.map(m => m.id) };
  });
  const total = per.reduce((a, p) => a + p.score, 0), max = per.reduce((a, p) => a + p.max, 0);
  return { per, total, max, percent: max ? Math.round((total / max) * 100) : 0 };
}

/**
 * 점수가 가장 높아지도록 실적을 고른다. 평가요소마다 '그 요소의 최고 구간에 닿는 가장 적은 실적'을 고르고(건수는 유사도·최근순,
 * 금액은 큰 금액순, 발주처 유형은 공공기관 우선) 합친 뒤, 점수가 줄지 않는 군더더기는 뺀다.
 * 평가요소를 못 찾았으면 유사도 순 상위 limit건만 고른다.
 */
export function selectBest(criteria, candidates, { cap = 10, fallback = 5, now = new Date() } = {}) {
  const priority = (a, b) => b.score - a.score || (b.year || 0) - (a.year || 0) || (b.amount || 0) - (a.amount || 0);
  if (!criteria?.length) return candidates.filter(c => c.similar).sort(priority).slice(0, fallback).map(c => c.id);
  const want = new Map();
  const take = (cand, order) => { if (!want.has(cand.id)) want.set(cand.id, order); };
  let order = 0;
  for (const c of criteria) {
    const pool = candidates.filter(cand => eligible(c, cand, now));
    if (!pool.length) continue;
    if (c.kind === 'count' || c.kind === 'period') {
      const best = tierFor(c.tiers, pool.length), need = best ? best.min : c.tiers.length ? 0 : 1;
      if (c.kind === 'count' && need) [...pool].sort(priority).slice(0, Math.max(1, Math.min(need, cap))).forEach(cand => take(cand, order++));
      else if (c.kind === 'period') [...pool].sort(priority).slice(0, 1).forEach(cand => take(cand, order++));
    } else if (c.kind === 'amount') {
      const byAmount = pool.filter(p => Number.isFinite(p.amount)).sort((a, b) => b.amount - a.amount);
      if (c.cumulative) {
        const top = c.tiers.at(-1)?.min ?? Infinity; let sum = 0;
        for (const cand of byAmount) { take(cand, order++); sum += cand.amount; if (sum >= top) break; }
      } else byAmount.slice(0, 1).forEach(cand => take(cand, order++));
    } else {
      const pubs = pool.filter(p => p.isPublic === true).sort(priority), pris = pool.filter(p => p.isPublic === false).sort(priority);
      const preferPublic = (c.scores?.public ?? 0) >= (c.scores?.private ?? 0);
      const first = preferPublic ? pubs : pris, second = preferPublic ? pris : pubs;
      (first[0] || second[0]) && take(first[0] || second[0], order++);
    }
  }
  let ids = [...want.entries()].sort((a, b) => a[1] - b[1]).map(([id]) => id).slice(0, cap);
  // 점수가 줄지 않는 실적은 뺀다(덜 중요한 것부터).
  let current = scoreSelection(criteria, candidates, ids, { now }).total;
  for (const id of [...ids].reverse()) {
    const trial = ids.filter(x => x !== id), s = scoreSelection(criteria, candidates, trial, { now }).total;
    if (s >= current && trial.length) { ids = trial; current = s; }
  }
  return ids;
}

/** 평가요소별 '인정되는 후보'와 근거 글. 화면의 체크리스트가 쓴다. */
export function reasonFor(c, cand) {
  const out = [];
  if (cand.similar) out.push(cand.reasons[0] || `제목 유사도 ${cand.sim}%`);
  else out.push('이 사업과 비슷한지는 직접 확인 필요');
  if (cand.year) out.push(`${cand.year}년`);
  if (c.kind === 'amount' || cand.amount) out.push(wonText(cand.amount));
  out.push(cand.isPublic === true ? '공공기관 발주(발주처명 기준 추정)' : cand.isPublic === false ? '민간 발주(발주처명 기준 추정)' : '발주처 유형 확인 필요');
  return out.join(' · ');
}

/** 화면에 보일 한국어 설명. */
export function explain(criteria, result, parsed = {}) {
  if (!criteria?.length) return ['제안요청서에서 수행실적 평가기준(배점)을 찾지 못했습니다. 사업명과 비슷한 순서로 실적을 골랐으니, 평가표를 확인해 체크를 조정하세요.'];
  const lines = [`수행실적 평가 ${result.max}점 만점 중 ${result.total}점(${result.percent}%)을 받을 수 있도록 실적을 골랐습니다.`];
  if (parsed.totalPoints) lines.push(`제안요청서의 전체 배점은 ${parsed.totalPoints}점으로 보이며, 실적으로 받을 수 있는 부분은 그중 ${result.max}점입니다.`);
  for (const p of result.per) {
    lines.push(`‘${p.label}’ ${p.max}점: ${p.note || '인정되는 실적이 없습니다'} → ${p.score}점 예상.${p.gap ? ` (${p.gap})` : ''}`);
  }
  lines.push('유사사업 여부는 사업명·분야 비교로, 공공기관 여부는 발주처 이름으로 추정한 것입니다. 제출 전에 실적 증빙과 발주처 유형을 꼭 확인하세요.');
  return lines;
}

/** 화면이 돌려보낸 평가요소를 계산에 쓸 수 있는 모양으로만 받는다. */
export function sanitizeCriteria(list) {
  const n = v => (Number.isFinite(Number(v)) ? Number(v) : 0);
  return (Array.isArray(list) ? list : []).slice(0, 20).filter(c => c && typeof c === 'object' && ['count', 'amount', 'clientType', 'period'].includes(c.kind) && n(c.max) > 0).map((c, i) => ({
    id: String(c.id || `c${i}`).slice(0, 20), label: String(c.label || '평가요소').slice(0, 60), kind: c.kind, max: n(c.max),
    tiers: (Array.isArray(c.tiers) ? c.tiers : []).slice(0, 12).filter(t => t && n(t.score) > 0).map(t => ({ min: n(t.min), score: n(t.score), unitText: typeof t.unitText === 'string' ? t.unitText.slice(0, 2) : undefined })).sort((a, b) => a.min - b.min),
    scores: c.scores && typeof c.scores === 'object' ? { public: n(c.scores.public), private: n(c.scores.private) } : undefined,
    cumulative: !!c.cumulative, windowYears: n(c.windowYears) || null, requireSimilar: c.requireSimilar !== false,
    clientType: ['public', 'private'].includes(c.clientType) ? c.clientType : null, raw: String(c.raw || '').slice(0, 400),
  }));
}
