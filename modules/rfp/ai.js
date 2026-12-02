/**
 * AI 조직도 추천 어댑터. 공급자·비용·보존정책 승인 전에는 비활성이다.
 * 활성화: RFP_AI_ENABLED=true + RFP_AI_ENDPOINT + RFP_AI_API_KEY (서버 환경변수, 값은 저장소에 두지 않는다).
 * 비활성이면 외부로 아무 것도 전송하지 않고 규칙 기반 초안(buildRuleBasedOrg)만 쓴다.
 */
export function aiStatus(env = process.env) {
  const on = env.RFP_AI_ENABLED === 'true' && !!env.RFP_AI_ENDPOINT && !!env.RFP_AI_API_KEY;
  return { enabled: on, reason: on ? '' : '외부 AI 공급자·비용·보존정책 승인 전이라 비활성입니다. 규칙 기반 초안만 제공합니다.' };
}
const ROLES = [['총괄 책임자', 120], ['사업 관리자', 84], ['실무 담당자', 36]];
/** 경력 개월 수와 요구 경력으로 역할을 배정하는 규칙 기반 조직 초안. 근거 없는 자격은 추정하지 않는다. */
export function buildRuleBasedOrg(people, requirement) {
  const pool = (Array.isArray(people) ? people : []).filter(p => p?.name).slice(0, 30);
  const known = pool.filter(p => p.months !== null && p.months !== undefined);
  const out = []; let lead = null;
  for (const p of known) {
    const role = (ROLES.find(([, m]) => p.months >= m) || ROLES[2])[0];
    const meets = requirement && p.careerVerified !== false ? p.months >= requirement.years * 12 : null;
    const source = p.careerVerified === false ? '명부 재직기간' : '확인된 경력';
    const reportsTo = role === '총괄 책임자' ? '' : (lead || '');
    if (role === '총괄 책임자' && !lead) lead = p.name;
    out.push({ id: p.id ?? null, name: p.name, role, reportsTo: role === '총괄 책임자' && lead !== p.name ? lead : reportsTo, reason: `${source} ${Math.floor(p.months / 12)}년 ${p.months % 12}개월` + (p.careerVerified === false ? ' · 해당 분야 경력 확인 필요' : meets === null ? '' : meets ? ' · 요구 경력 충족' : ' · 요구 경력 미달') });
  }
  const unknown = pool.length - known.length;
  return { roles: out.slice(0, 15), notes: unknown ? [`경력 미확인 ${unknown}명은 역할 배정에서 제외했습니다. 확인 필요.`] : [], source: 'rule' };
}
export async function recommendOrgWithAI({ rfpText, candidates }, { env = process.env, fetchImpl = fetch } = {}) {
  const st = aiStatus(env); if (!st.enabled) throw Object.assign(new Error(st.reason), { code: 'AI_DISABLED' });
  const pool = candidates.slice(0, 30).map((p, i) => ({ id: i, department: String(p.department || '').slice(0, 80), position: String(p.position || '').slice(0, 80), months: p.months ?? null }));
  const res = await fetchImpl(env.RFP_AI_ENDPOINT, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${env.RFP_AI_API_KEY}` },
    body: JSON.stringify({ messages: [{ role: 'system', content: 'RFP 요구를 근거로 수행조직도 초안을 작성하세요. 후보 ID 외 인물 생성 금지. 확인 불가 경력·자격은 추정 금지. JSON {roles:[{id,role,reportsTo,reason}]}만 반환.' }, { role: 'user', content: JSON.stringify({ rfp: String(rfpText).slice(0, 16000), candidates: pool }) }], temperature: 0.2 }), signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error('AI 공급자 응답 오류');
  const data = await res.json(); let parsed;
  try { parsed = JSON.parse(data.text ?? data.choices?.[0]?.message?.content ?? ''); } catch { throw new Error('AI 응답 형식이 올바르지 않습니다.'); }
  const seen = new Set();
  const roles = (parsed.roles || []).slice(0, 15).filter(r => Number.isInteger(r.id) && pool[r.id] && !seen.has(r.id) && seen.add(r.id))
    .map(r => ({ id: candidates[r.id].id ?? null, name: candidates[r.id].name, role: String(r.role || '').slice(0, 100), reportsTo: String(r.reportsTo || '').slice(0, 100), reason: String(r.reason || '').slice(0, 250) }));
  return { roles, notes: ['AI 초안입니다. 담당자가 근거를 확인해야 합니다.'], source: 'ai' };
}
