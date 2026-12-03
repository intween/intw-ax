/**
 * 세부계획안 문단을 Claude로 다시 쓴다(묶음 하나씩). ANTHROPIC_API_KEY가 있을 때만 쓸 수 있다.
 * 문서 본문 문단·제안요청서 본문·사용자가 적은 주제와 방향을 보낸다. 회사 인력 명부·개인 값은 보내지 않는다.
 */
import Anthropic from '@anthropic-ai/sdk';
import { AI_MODEL, aiPlanEnabled } from '../rfp/ai-plan.js';

export const PLAN_MODES = Object.freeze({
  rfp: '제안요청서를 바탕으로 새 세부계획안 작성 (양식은 이 문서)',
  refresh: '이 문서(이전 세부계획안)를 새 주제·방향에 맞게 고쳐 쓰기',
  transfer: '제안요청서 과업 내용을 이 양식에 그대로 옮기기',
});

const SYSTEM = `당신은 한국 공공·창업지원 사업의 세부계획안(수행계획서)을 쓰는 담당자입니다.
기존 세부계획안 문서의 문단 목록이 [id] 순서대로 주어집니다. 이 문서는 양식입니다. 문단 구조·순서·개수는 그대로 두고, 각 문단의 글만 새 사업에 맞게 바꿉니다.
지켜야 할 것:
- 바꿀 문단만 replacements에 {id, text}로 돌려줍니다. 표 머리글·'구분'·'시간' 같은 라벨, 그대로 써도 되는 문단은 빼세요.
- 문단 앞머리의 기호·번호·라벨(예: '❍ 목적 : ', '- ', '① ', 'A1. ')은 글자 그대로 유지하고 그 뒤 내용만 바꿉니다.
- 원래 문단과 비슷한 길이(±30%)로 씁니다. 표 칸(표·행·열 표시가 있는 문단)은 원래만큼 짧게 씁니다. 줄바꿈·마크다운·이모지를 넣지 않습니다.
- 날짜·시간·회차·인원·금액은 제안요청서나 사용자 방향에 근거가 있을 때만 바꿉니다. 근거가 없으면 원래 형식을 살려 '○○' 자리표시로 둡니다(예: 2026. ○○. ○○.).
- 사람 이름·소속·이력·연락처는 지어내지 않습니다. 사용자 방향에 주어진 사람이 아니면 '○○○'로 두고, 직함 등은 원래 형식만 살립니다.
- 사업명·기관명은 사용자 주제와 제안요청서를 따릅니다. 문서 전체가 한 사업 이야기가 되도록 앞뒤 문단과 어긋나지 않게 씁니다.
- 확인이 필요한 점은 notes에 짧게 적습니다.`;

const MODE_RULE = {
  rfp: '방식: 제안요청서의 과업·목표·일정과 사용자의 주제·방향으로 새 계획을 씁니다. 양식 문서의 예전 사업 내용은 남기지 않습니다.',
  refresh: '방식: 양식 문서(이전 세부계획안)의 좋은 구성과 표현은 살리되, 사용자의 주제·방향(과 제안요청서가 있으면 그 내용)에 맞게 고칩니다.',
  transfer: '방식: 제안요청서에 적힌 과업 내용·명칭·수량·일정을 최대한 그대로 옮깁니다. 새로 지어내는 문장은 최소로 합니다.',
};

const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['replacements', 'notes'],
  properties: {
    replacements: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'text'], properties: { id: { type: 'string' }, text: { type: 'string' } } } },
    notes: { type: 'array', items: { type: 'string' } },
  },
};

export const PLAN_RFP_CHARS = 30000;
const clip = (s, n) => String(s ?? '').slice(0, n);
const where = u => (u.table ? ` (표${u.table}·${u.row + 1}행·${u.col + 1}열)` : '');

/** 묶음 하나를 다시 쓴다. 돌려받은 id는 이 묶음 안의 것만, 글은 길이를 제한해 받는다. */
export async function writePlanChunk({ mode = 'rfp', topic = '', direction = '', rfpText = '', outline = '', units = [], part = '' }, { client, env = process.env } = {}) {
  if (!PLAN_MODES[mode]) throw new Error('작성 방식을 확인해 주세요.');
  if (!client && !aiPlanEnabled(env)) throw new Error('Claude API 키가 설정되지 않아 세부계획안을 쓸 수 없습니다.');
  if (!Array.isArray(units) || !units.length || units.length > 80) throw new Error('문단 묶음이 올바르지 않습니다.');
  const anthropic = client ?? new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const list = units.map(u => `[${u.id}]${where(u)} ${clip(u.text, 1200)}`).join('\n');
  const response = await anthropic.beta.messages.create({
    model: AI_MODEL,
    max_tokens: 12000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
    // 묶음마다 같은 앞부분(지침·제안요청서·방향·문서 뼈대)은 캐시해 두 번째 묶음부터 다시 읽지 않는다.
    system: [
      { type: 'text', text: SYSTEM },
      { type: 'text', text: `${MODE_RULE[mode]}\n<topic>${clip(topic, 300)}</topic>\n<direction>${clip(direction, 3000)}</direction>\n<rfp>\n${clip(rfpText, PLAN_RFP_CHARS)}\n</rfp>\n<outline>\n${clip(outline, 3000)}\n</outline>`, cache_control: { type: 'ephemeral' } },
    ],
    messages: [{ role: 'user', content: `이번 묶음${part ? `(${part})` : ''}의 문단:\n<paragraphs>\n${list}\n</paragraphs>` }],
  });
  if (response.stop_reason === 'refusal') throw new Error('AI가 이 요청을 처리하지 않았습니다.');
  if (response.stop_reason === 'max_tokens') throw new Error('AI 응답이 길이 제한에 걸렸습니다. 문서를 나눠 주세요.');
  const out = JSON.parse(response.content.filter(b => b.type === 'text').map(b => b.text).join(''));
  const byId = new Map(units.map(u => [u.id, u]));
  const replacements = (out.replacements || []).filter(r => byId.has(r.id) && typeof r.text === 'string')
    .map(r => ({ id: r.id, text: clip(r.text.replace(/[\r\n]+/g, ' ').trim(), Math.max(80, byId.get(r.id).text.length * 3 + 100)) }))
    .filter(r => r.text);
  return { replacements, notes: (out.notes || []).map(n => clip(n, 200)).slice(0, 5) };
}
