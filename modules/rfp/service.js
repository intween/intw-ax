/** API 라우트가 호출하는 액션 모음. 요청 파싱·검증·응답 형태를 한곳에 둔다(테스트 가능). */
import { analyzeHwpx, fillHwpx, orgLayout } from './hwpx.js';
import { extractSubmissionRequirements } from './requirements.js';
import { extractText } from './text.js';
import { compareTexts } from './compare.js';
import { comparisonPdf } from './comparePdf.js';
import { recommendForRfp, recommendPeople } from './recommend.js';
import { buildRuleBasedOrg } from './ai.js';
import { applyTeamPlan, ruleTeamPlan, sanitizeTeamPlan } from './team-plan.js';
import { aiPlanEnabled, aiTeamPlan } from './ai-plan.js';
import { buildPerson, renderCertificate } from './certificate.js';
import { evaluateDocuments } from './documents.js';

export const MAX_UPLOAD = 4 * 1024 * 1024; // Vercel 함수 요청 본문 한도(4.5MB) 안쪽
export class UserError extends Error { constructor(message, status = 400) { super(message); this.status = status; } }

async function fileBytes(form, key) {
  const f = form.get(key);
  if (!f || typeof f === 'string' || typeof f.arrayBuffer !== 'function') throw new UserError('파일이 필요합니다.');
  if (f.size > MAX_UPLOAD) throw new UserError('파일은 4MB 이하만 올릴 수 있습니다.', 413);
  return { name: String(f.name || '문서').slice(0, 200), bytes: new Uint8Array(await f.arrayBuffer()) };
}
function json(form, key, fallback) {
  const raw = form.get(key); if (raw == null || raw === '') return fallback;
  if (typeof raw !== 'string' || raw.length > 600_000) throw new UserError(`${key} 값이 올바르지 않습니다.`);
  try { return JSON.parse(raw); } catch { throw new UserError(`${key} 값이 올바르지 않습니다.`); }
}
const b64 = bytes => Buffer.from(bytes).toString('base64');

export const actions = {
  async status() { return { ai: { enabled: aiPlanEnabled() }, limits: { uploadBytes: MAX_UPLOAD }, formats: { fill: ['hwpx'], text: ['hwp', 'hwpx', 'pdf'] } }; },
  async analyze(form) {
    const { name, bytes } = await fileBytes(form, 'file');
    const analysis = analyzeHwpx(bytes, { fileName: name });
    const requirements = extractSubmissionRequirements(bytes, { fileName: name });
    const { text } = await extractText(name, bytes);
    return { analysis, requirements, recommendationText: text.slice(0, 10000), aiPlan: aiPlanEnabled() };
  },
  async fill(form, { staff, performance, pool = [] }) {
    const { name, bytes } = await fileBytes(form, 'file');
    // 작성안: 검증 단계에서 만든 것을 다시 받으면 그대로 쓰고(같은 결과), 없으면 규칙 → Claude 순으로 만든다.
    let plan = sanitizeTeamPlan(json(form, 'plan', null), staff);
    if (!plan) {
      const { unitSlots, unitNames } = orgLayout(bytes, { fileName: name });
      const { text } = staff.length ? await extractText(name, bytes) : { text: '' };
      // 사람별 주요 실적 후보: 회사 실적 중 이 제안요청서와 비슷한 순(없으면 선택한 실적).
      const similar = pool.length ? recommendForRfp({ name, body: text, performances: pool, staff: [] }).matches : [];
      const byId = new Map(pool.map(p => [p.id, p]));
      const works = similar.length ? similar.map(m => byId.get(m.id) || m).slice(0, 12) : performance;
      plan = ruleTeamPlan(staff, works, { unitSlots, unitNames });
      if (staff.length && aiPlanEnabled() && form.get('ai') !== '0') {
        try {
          plan = await aiTeamPlan({ rfpText: text, staff, performance: works, base: plan, unitSlots, unitNames });
        } catch {
          plan.notes = [...plan.notes, 'AI 작성안을 만들지 못해 규칙 기반 작성안을 썼습니다.'];
        }
      }
    }
    const out = fillHwpx(bytes, { fileName: name, mappings: json(form, 'mappings', undefined), staff: applyTeamPlan(staff, plan), performance, team: plan });
    const { verification, ...rest } = out.report;
    const summary = { ...rest, verification: { matchedStaffIds: verification.matchedStaffIds, matchedPerformanceIds: verification.matchedPerformanceIds, missingStaffIds: verification.missingStaffIds, missingPerformanceIds: verification.missingPerformanceIds, checkedCells: verification.checkedCells, missingFields: verification.missingFields } };
    // 일부 인력·실적이 서식에 다 들어가지 않아도 파일은 내준다. 빠진 사람은 경고로 알린다.
    const missing = staff.filter(p => verification.missingStaffIds.includes(String(p.id))).map(p => p.name).filter(Boolean);
    if (missing.length) summary.warnings = [`서식에 자리가 없어 넣지 못한 인력: ${missing.slice(0, 10).join(', ')}${missing.length > 10 ? ` 외 ${missing.length - 10}명` : ''}. 한컴에서 행을 추가해 주세요.`, ...summary.warnings];
    return { fileName: out.fileName, report: summary, plan, downloadBlocked: false, dataBase64: form.get('preview') === '1' ? null : b64(out.bytes) };
  },
  async text(form) {
    const { name, bytes } = await fileBytes(form, 'file');
    const { kind, text } = await extractText(name, bytes);
    return { kind, chars: text.length, text: text.slice(0, 60000), truncated: text.length > 60000 };
  },
  async compare(form) {
    const [a, b] = [await fileBytes(form, 'before'), await fileBytes(form, 'after')];
    const [ta, tb] = [await extractText(a.name, a.bytes), await extractText(b.name, b.bytes)];
    return compareTexts(a.name, ta.text, b.name, tb.text);
  },
  async 'compare-pdf'(body) {
    if (!body || typeof body !== 'object') throw new UserError('보고서가 필요합니다.');
    return { fileName: '제안요청서_개정비교.pdf', bytes: await comparisonPdf(body) };
  },
  async recommend(body, { staff, performance }) {
    if (!body || typeof body !== 'object') throw new UserError('요청이 올바르지 않습니다.');
    return recommendForRfp({ name: body.name, body: body.body, bidTitle: body.bidTitle, performances: performance, staff });
  },
  async org(body, { staff }) {
    const text = String(body?.text || '').slice(0, 60000);
    if (!text.trim()) throw new UserError('본문을 입력해 주세요.');
    const { requirement, people } = recommendPeople(text, staff);
    return buildRuleBasedOrg(people, requirement);
  },
  async certificate(form, { person: employee }) {
    const { name, bytes } = await fileBytes(form, 'template');
    const person = buildPerson({ name: employee.name, dept: employee.department, title: employee.position, joinDate: employee.hired_on });
    const out = renderCertificate(bytes, json(form, 'sample', {}), person, { fileName: name });
    return { fileName: out.fileName, replaced: out.replaced, warnings: out.warnings, dataBase64: b64(out.bytes) };
  },
  async documents(body) { return { items: evaluateDocuments(body?.items) }; },
};
export const FORM_ACTIONS = new Set(['analyze', 'fill', 'text', 'compare', 'certificate']);
