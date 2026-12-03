/**
 * 제안서 서식에 넣을 '작성안': 누가 PM이고, 어떤 부문을 맡고, 무슨 업무를 하는지.
 * 규칙 기반 작성안은 언제나 만들 수 있고, Claude 작성안(ai-plan.js)이 있으면 그 위에 덮어쓴다.
 * 이름·연락처 같은 값은 여기서 만들지 않는다. 명부에 있는 값만 옮긴다.
 */
export const COMPANY_NAME = '(주)인트윈';
const RANKS = ['대표이사', '대표', '부사장', '전무', '상무', '이사', '본부장', '센터장', '실장', '부장', '수석', '팀장', '디렉터', '파트장', '차장', '책임', '과장', '대리', '매니저', '선임', '주임', '연구원', '사원', '인턴'];
export const rankOf = position => { const p = String(position || ''); const i = RANKS.findIndex(r => p.includes(r)); return i < 0 ? RANKS.length : i; };
const UNITS = [
  [/디자인|그래픽|브랜드/, '디자인', '디자인'],
  [/영상|미디어|방송|콘텐츠|촬영/, '콘텐츠', '콘텐츠 제작'],
  [/홍보|마케팅|PR|SNS/i, '홍보', '홍보'],
  [/경영|지원|회계|재무|총무|인사/, '행정', '행정·정산'],
  [/개발|IT|시스템|데이터|플랫폼/i, '시스템', '시스템 운영'],
  [/기획|전략|사업|운영|컨설팅|교육|행사/, '운영', '기획·운영'],
];
const unitOf = person => UNITS.find(([re]) => re.test(`${person.department || ''} ${person.position || ''}`)) || [null, '운영', '사업 운영'];
/** 서식 칸이 좁으므로 실적은 1건(앞의 연도 빼고 22자 이내)과 '외 N건'으로 줄인다. */
export function shortWorks(list) {
  const items = list.filter(Boolean);
  if (!items.length) return '';
  const title = items[0].replace(/^\s*(?:20|19)\d{2}\s*(?:년도|년)?\s*/, '').trim() || items[0];
  const first = title.length > 22 ? `${title.slice(0, 21)}…` : title;
  return items.length > 1 ? `${first} 외 ${items.length - 1}건` : first;
}

/** 입사일부터 기준일까지 당사 재직기간 'N년 M개월'. */
export function tenureText(hiredOn, now = new Date()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(hiredOn || ''));
  if (!m) return '';
  let months = (now.getUTCFullYear() - Number(m[1])) * 12 + (now.getUTCMonth() + 1 - Number(m[2])) - (now.getUTCDate() < Number(m[3]) ? 1 : 0);
  if (months < 0) return '';
  const y = Math.floor(months / 12), mo = months % 12;
  return [y && `${y}년`, (mo || !y) && `${mo}개월`].filter(Boolean).join(' ');
}

/** 그 사람 입사 후의 실적 최대 2건(받은 순서 = 제안요청서와 비슷한 순). 회사 실적이므로 개인 참여 여부는 사람이 확인한다. */
function mainWorkFor(person, performance) {
  const since = Number(String(person.hiredOn || '').slice(0, 4)) || 0;
  return shortWorks(performance.filter(p => !since || Number(p.year) >= since).slice(0, 2).map(p => p.taskName));
}

export function ruleTeamPlan(staff, performance = [], { unitSlots = 0 } = {}) {
  const people = staff.filter(p => p && p.id && p.name);
  const ceo = people.find(p => /대표/.test(p.position || ''));
  // PM은 대표가 아닌 상근 인력 중 직위가 가장 높은 사람. 비상근은 상근이 없을 때만.
  const seniority = (a, b) => (a.workType === '비상근') - (b.workType === '비상근') || rankOf(a.position) - rankOf(b.position);
  const others = people.filter(p => p !== ceo).sort(seniority);
  const lead = others.length >= 2 ? others[0] : ceo || others[0];
  const groups = new Map(), unitName = new Map();
  for (const p of people) {
    if (p === lead || (p === ceo && ceo !== lead)) continue;
    const [, unit] = unitOf(p);
    if (!groups.has(unit)) groups.set(unit, []);
    groups.get(unit).push(p);
  }
  // 조직도 부문 칸이 더 많으면, 가장 큰 부문의 막내를 아직 없는 부문으로 옮겨 칸 수를 맞춘다.
  const spare = UNITS.map(([, name]) => name).filter(name => !groups.has(name));
  while (unitSlots && groups.size < unitSlots && spare.length) {
    const [, biggest] = [...groups].sort((a, b) => b[1].length - a[1].length)[0] || [];
    if (!biggest || biggest.length < 2) break;
    const moved = biggest.sort(seniority).pop();
    groups.set(spare.shift(), [moved]);
  }
  for (const [name, list] of groups) for (const p of list) unitName.set(p, name);
  const roleOf = p => UNITS.find(([, name]) => name === unitName.get(p))?.[2] || unitOf(p)[2];
  const divisions = [...groups].map(([name, list]) => {
    const sorted = list.sort((a, b) => rankOf(a.position) - rankOf(b.position));
    return { name: `${name} 부문`, leadId: sorted[0].id, memberIds: sorted.map(p => p.id) };
  });
  const members = Object.fromEntries(people.map(p => [p.id, {
    role: p === lead ? '총괄(PM)' : p === ceo ? '사업 자문' : roleOf(p),
    assignment: p.workType === '비상근' ? '참여' : '전담',
    mainWork: mainWorkFor(p, performance),
  }]));
  return { source: 'rule', ceoId: ceo?.id ?? null, leadId: lead?.id ?? null, divisions, members, notes: [] };
}

/** 작성안 값을 인력 레코드에 붙이고, 표에 들어갈 순서(PM → 대표 → 직위순)로 정렬한다. */
export function applyTeamPlan(staff, plan, { now = new Date() } = {}) {
  const order = p => (p.id === plan.leadId ? -2 : p.id === plan.ceoId ? -1 : rankOf(p.position));
  return [...staff].sort((a, b) => order(a) - order(b)).map(p => {
    const m = plan.members?.[p.id] || {};
    return { ...p, company: COMPANY_NAME, role: m.role || p.role, assignment: m.assignment, mainWork: m.mainWork || undefined, tenureText: tenureText(p.hiredOn, now) };
  });
}

/** 브라우저가 돌려보낸 작성안(검증 단계 결과)을 다시 쓸 때, 선택한 인력 안의 값만 받는다. */
export function sanitizeTeamPlan(raw, staff) {
  if (!raw || typeof raw !== 'object') return null;
  const ids = new Set(staff.map(p => p.id));
  const text = (v, n) => (typeof v === 'string' ? v.replace(/[\x00-\x1f]/g, ' ').trim().slice(0, n) : '');
  const id = v => (ids.has(v) ? v : null);
  const members = {};
  for (const [key, m] of Object.entries(raw.members || {})) {
    if (!ids.has(key) || !m || typeof m !== 'object') continue;
    members[key] = { role: text(m.role, 40), assignment: ['전담', '참여'].includes(m.assignment) ? m.assignment : '', mainWork: text(m.mainWork, 200) };
  }
  const divisions = (Array.isArray(raw.divisions) ? raw.divisions : []).slice(0, 8).map(d => ({
    name: text(d?.name, 30), leadId: id(d?.leadId), memberIds: (Array.isArray(d?.memberIds) ? d.memberIds : []).filter(v => ids.has(v)).slice(0, 20),
  })).filter(d => d.name && d.leadId);
  return { source: raw.source === 'ai' ? 'ai' : 'rule', ceoId: id(raw.ceoId), leadId: id(raw.leadId), divisions, members, notes: (Array.isArray(raw.notes) ? raw.notes : []).map(n => text(n, 200)).filter(Boolean).slice(0, 5) };
}
