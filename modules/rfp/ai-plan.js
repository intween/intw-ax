/**
 * Claude로 제안서 작성안(PM·부문·담당업무·전담 여부·주요 실적)을 만든다.
 * 서버 환경변수 ANTHROPIC_API_KEY가 있을 때만 켜진다. 실패하면 규칙 기반 작성안을 그대로 쓴다.
 * Claude에는 이름·이메일·생년월일 같은 개인 값을 보내지 않는다. 사람은 S1, S2… 번호와 직위·부서·근무형태·재직기간·학위·전공만 보낸다.
 */
import Anthropic from '@anthropic-ai/sdk';
import { capabilityFor, fitDivisions, shortWorks, tenureText } from './team-plan.js';

export const AI_MODEL = 'claude-opus-5-5';
export const aiPlanEnabled = (env = process.env) => Boolean(env.ANTHROPIC_API_KEY);

const SYSTEM = `당신은 한국 공공기관 입찰 제안서의 '과업수행 조직 및 참여 인력' 서식을 작성하는 제안 담당자입니다.
제안요청서 본문과 회사가 고른 참여 인력·수행 실적이 주어집니다. 다음을 정합니다.
- 사업책임자(PM) 한 명: 직위와 재직기간, 제안요청서가 요구하는 자격을 보고 고릅니다. 대표이사는 다른 적임자가 없을 때만 PM으로 둡니다.
- 수행 부문 2~4개: 제안요청서의 과업 구성(예: 행사 운영, 홍보, 콘텐츠 제작, 정산)에 맞춘 짧은 이름(8자 이내, '부문' 붙이지 않음)과 부문장, 소속 인원.
- 사람마다 담당업무: 좁은 서식 칸에 들어갈 짧은 말(8자 이내, 예: '총괄(PM)', '프로그램 운영', '온라인 홍보').
- 구분: 상근이면 '전담', 비상근이면 '참여'가 기본입니다. 제안요청서가 전담 인원 수를 요구하면 그에 맞춥니다.
- 주요 수행실적(main_work): 그 사람의 입사 후 연도인 실적 중 담당업무와 가까운 것 최대 2개(P 번호).
- 주요업무 수행능력(capability): 그 사람이 '이 사업'에서 맡는 담당업무에 맞춘 역량 설명 한 줄(공백 포함 18자 이내의 짧은 구). 예: 총괄 PM → '행사 운영 총괄·일정 관리'. 사업명·실적명·기관명·'외 N건'을 쓰지 않고, 제안요청서의 과업 성격에 맞는 일을 적습니다.
주어진 사람·실적 번호 밖의 인물이나 실적, 경력·자격을 지어내지 않습니다. 근거가 부족하면 notes에 확인할 점을 짧게 적습니다.`;

const SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['pm', 'divisions', 'people', 'notes'],
  properties: {
    pm: { type: 'string' },
    divisions: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['name', 'lead', 'members'],
      properties: { name: { type: 'string' }, lead: { type: 'string' }, members: { type: 'array', items: { type: 'string' } } } } },
    people: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['ref', 'role', 'assignment', 'main_work', 'capability'],
      properties: { ref: { type: 'string' }, role: { type: 'string' }, capability: { type: 'string' }, assignment: { type: 'string', enum: ['전담', '참여'] }, main_work: { type: 'array', items: { type: 'string' } } } } },
    notes: { type: 'array', items: { type: 'string' } },
  },
};

/** Claude가 쓴 수행능력 글을 다듬는다. 실적 제목이 그대로 들어 있거나 비었으면 null(규칙 문구로 대신한다). */
export function cleanCapability(raw, performance = []) {
  const text = String(raw || '').replace(/[\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (text.length < 4 || text.length > 24 || /외\s*\d+\s*건/.test(text)) return null;
  const compact = text.replace(/\s/g, '');
  const titles = performance.map(p => String(p.taskName || '').replace(/^\s*(?:20|19)\d{2}\s*(?:년도|년)?\s*/, '').replace(/\s/g, '')).filter(t => t.length >= 6);
  return titles.some(t => compact.includes(t)) ? null : text;
}

/** 규칙 작성안(base)을 Claude 작성안으로 바꾼다. 응답을 검증하지 못하면 예외를 던진다. */
export async function aiTeamPlan({ rfpText, staff, performance, base, unitSlots = 0, unitNames = [], topic = '' }, { client, env = process.env, now = new Date() } = {}) {
  if (!client && !aiPlanEnabled(env)) throw Object.assign(new Error('AI 작성 도우미가 꺼져 있습니다.'), { code: 'AI_DISABLED' });
  const anthropic = client || new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, timeout: 90_000, maxRetries: 1 });
  const people = staff.map((p, i) => ({ ref: `S${i + 1}`, position: p.position || '', department: p.department || '', work_type: p.workType || '',
    tenure: tenureText(p.hiredOn, now) || '미상', hired_year: String(p.hiredOn || '').slice(0, 4) || '미상', degree: p.educationDegree || '', major: p.educationMajor || '' }));
  const works = performance.map((p, i) => ({ ref: `P${i + 1}`, title: p.taskName || '', year: p.year || '', client: p.client || p.issuer || '' }));
  const response = await anthropic.beta.messages.create({
    model: AI_MODEL,
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
    system: SYSTEM,
    messages: [{ role: 'user', content: `<rfp>\n${String(rfpText || '')}\n</rfp>\n<people>${JSON.stringify(people)}</people>\n<performance>${JSON.stringify(works)}</performance>${unitSlots ? `\n서식의 조직도에는 사업책임자 아래 부문 칸이 ${unitSlots}개 있습니다. 인원이 되면 부문을 ${unitSlots}개로 맞추세요.` : ''}${unitNames.some(Boolean) ? `\n조직도 부문 칸에 이미 적힌 이름(왼쪽부터): ${unitNames.map(n => n || '(빈칸)').join(', ')}. 적힌 이름은 그대로 쓰고 같은 순서로 두세요.` : ''}` }],
  });
  if (response.stop_reason === 'refusal') throw new Error('AI가 이 요청을 처리하지 않았습니다.');
  if (response.stop_reason === 'max_tokens') throw new Error('AI 응답이 길이 제한에 걸렸습니다.');
  const text = response.content.filter(b => b.type === 'text').map(b => b.text).join('');
  const out = JSON.parse(text);
  const idOf = ref => staff[Number(/^S(\d+)$/.exec(String(ref))?.[1]) - 1]?.id ?? null;
  const workOf = ref => performance[Number(/^P(\d+)$/.exec(String(ref))?.[1]) - 1] ?? null;
  const leadId = idOf(out.pm);
  if (!leadId) throw new Error('AI 작성안의 PM을 확인하지 못했습니다.');
  const members = { ...base.members };
  for (const p of out.people || []) {
    const id = idOf(p.ref); if (!id) continue;
    const picked = (p.main_work || []).map(workOf).filter(Boolean).slice(0, 2).map(w => w.taskName);
    members[id] = { role: String(p.role || '').slice(0, 20) || base.members[id]?.role, assignment: p.assignment === '참여' ? '참여' : '전담', mainWork: shortWorks(picked) || base.members[id]?.mainWork, capability: cleanCapability(p.capability, performance) || (p.role ? capabilityFor(p.role, topic || base.topic) : base.members[id]?.capability) };
  }
  const fixedNames = new Set(unitNames.filter(Boolean));
  const divisionName = raw => { const n = String(raw || '').trim().slice(0, 20); return fixedNames.has(n) || /(부문|분야|팀|파트)$/.test(n) ? n : `${n} 부문`; };
  const divisions = (out.divisions || []).slice(0, 6).map(d => ({ name: divisionName(d.name), leadId: idOf(d.lead), memberIds: (d.members || []).map(idOf).filter(Boolean) }))
    .filter(d => d.leadId && d.name.trim() !== '부문');
  const positionOf = id => staff.find(p => p.id === id)?.position;
  return { ...base, source: 'ai', leadId, divisions: divisions.length ? fitDivisions(divisions, unitSlots, positionOf) : base.divisions, members, notes: (out.notes || []).map(n => String(n).slice(0, 200)).slice(0, 5) };
}
