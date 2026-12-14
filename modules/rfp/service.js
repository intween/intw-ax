/** API 라우트가 호출하는 액션 모음. 요청 파싱·검증·응답 형태를 한곳에 둔다(테스트 가능). */
import { analyzeHwpx, fillHwpx, orgLayout, periodText } from './hwpx.js';
import { normalizeLabel } from './labels.js';
import { extractSubmissionRequirements } from './requirements.js';
import { extractText } from './text.js';
import { compareTexts } from './compare.js';
import { comparisonPdf } from './comparePdf.js';
import { recommendForRfp, recommendPeople } from './recommend.js';
import { buildRuleBasedOrg } from './ai.js';
import { applyTeamPlan, ruleTeamPlan, sanitizeTeamPlan } from './team-plan.js';
import { aiPlanEnabled, aiTeamPlan } from './ai-plan.js';
import { buildCandidates, explain, parseEvaluation, sanitizeCriteria, scoreSelection, selectBest } from './evaluation.js';
import { buildPerson, renderCertificate } from './certificate.js';
import { evaluateDocuments } from './documents.js';
import { applyPlan, chunkUnits, outlineOf, planUnits } from '../plan/doc.js';
import { aiFillChunk, aiPickPerf, aiPlanTeam, fillAiEnabled, FILL_MODEL, readBaseWorkbook, saveBaseData } from './fill-data.js';
import { PLAN_MODES, PLAN_RFP_CHARS, writePlanChunk } from '../plan/ai.js';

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
/** 사업 성격(분야) 판정용: 파일 이름과 본문 머리말. */
const topicOf = (name, text) => [String(name || '').replace(/\.(hwpx?|pdf)$/i, '').replace(/제안\s*요청서/g, ' ').trim(), String(text || '').split(/\n/).slice(0, 6).join(' ').slice(0, 200)].filter(Boolean).join(' ');

const HEADER_LIKE = /^(?:참여|사업|계약|수행|담당|발주)?(?:기간|금액|내용|개요|업무|기관|처|율|명)(?:\(|$|\/)|^(?:구분|비고|연번|성명|직위|소속)/;
/** 제안요청서 본문에서 사업명. '사업명' 칸 다음 줄 → 「…」 인용 → 파일 이름 순. */
export function projectNameOf(text, name = '') {
  const lines = String(text || '').split('\n').map(l => l.trim()).filter(Boolean);
  const clean = v => String(v || '').replace(/[「」『』]/g, '').replace(/\s+/g, ' ').trim();
  const squash = l => l.replace(/\s/g, '');
  // 표지 제목: 맨 앞 줄의 '2027년 ○○ 행사대행용역 제안요청서'.
  const cover = lines.slice(0, 8).map(l => clean(l)).find(l => /(?:19|20)\d{2}\s*년/.test(l) && /제안\s*요청서\s*$/.test(l) && l.replace(/제안\s*요청서\s*$/, '').trim().length >= 8);
  if (cover) return cover.replace(/\s*제안\s*요청서\s*$/, '').slice(0, 150);
  // '사 업 명 : 이름'·'사 업 명이름주관기관…'·'사 업 명' 다음 줄. 표 머리글 줄(기간·금액·발주처…)은 이름이 아니다.
  const tableDump = v => v.length > 70 || (squash(v).match(/기간|금액|발주처|완료여부|비고|구분|연번|성명|직위/g) || []).length >= 2 || HEADER_LIKE.test(squash(v));
  for (const [i, l] of lines.entries()) {
    if (!/^사\s*업\s*명/.test(l)) continue;
    const rest = clean(l.replace(/^사\s*업\s*명\s*[:：]?\s*/, '').replace(/\s*주\s*관\s*기\s*관.*$/, ''));
    if (rest.length >= 6 && !tableDump(rest) && !/^(?:칭|기간|금액|비|내용|명|및|등|은|는|이|가|을|를|의)(?:\s|$)|^(?:칭|기간|금액|비|내용|명)/.test(rest) && !/(?:\.{3,}|…)\s*\d*$|(?:입니다|한다|된다|있다)\.?$/.test(rest)) return rest.slice(0, 150);
    const next = clean(lines[i + 1]);
    if (squash(l).replace(/[:：]/g, '') === '사업명' && next.length >= 6 && !tableDump(next)) return next.slice(0, 150);
  }
  // 따옴표 인용: 사업·용역·행사처럼 사업 이름다운 것 중 가장 자주 나온 것(규정·법령 이름은 제외).
  const quotes = lines.flatMap(l => [...l.matchAll(/[「『]([^」』]{6,120})[」』]/g)].map(m => clean(m[1]))).filter(q => /용역|사업|행사|운영|대행/.test(q) && !/규정|법률|시행령|지침|조례|고시|훈령|규칙/.test(q));
  const count = new Map(); for (const q of quotes) count.set(q, (count.get(q) || 0) + 1);
  const best = [...count].sort((a, b) => b[1] - a[1])[0]?.[0];
  return clean(best || String(name).replace(/\.(hwpx?|pdf)$/i, '').replace(/제안\s*요청서/g, ''));
}
/** 사업기간 글을 '계약체결일 ~ 2027.1.31.'·'2027.1.1. ~ 2027.12.31.' 꼴로. '2027년 1월 1일부터 12월 31일까지 (12개월)'도 읽는다. */
const periodClean = raw => {
  const src = String(raw || '').replace(/[∼～]/g, '~').replace(/(\d{4})\.\s*(\d{1,2})\.\s*(\d{1,2})(\.?)/g, '$1.$2.$3$4').replace(/\([^)]*\)/g, ' ').trim();
  let t = src;
  const year = Number(/(\d{4})\s*년/.exec(t)?.[1]);
  t = t.replace(/(\d{4})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일/g, '$1.$2.$3.').replace(/부터\s*(?=[\d~])/g, ' ~ ').replace(/까지/g, '');
  if (year) t = t.replace(/(\d{4})\.(\d{1,2})\.\d{1,2}\.\s*~\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일/, (m, y, sm, em, ed) => `${m.slice(0, m.indexOf('~'))}~ ${Number(em) < Number(sm) ? Number(y) + 1 : y}.${em}.${ed}.`);
  t = t.replace(/\s*~\s*/g, ' ~ ').replace(/\s+/g, ' ').trim();
  // 날짜가 아닌 설명('계약일로부터 6개월')은 범위로 꾸미지 않는다.
  return /\d{4}\.\d{1,2}/.test(t) || /^계약체결일 ~ /.test(t) ? t : src.replace(/\s+/g, ' ');
};
/** 사업기간. 서식 안의 '사업기간 년 월 일부터' 같은 빈 틀은 건너뛰고 숫자가 든 것만 쓴다. 없으면 빈 글. */
export function periodOf(text) {
  const all = String(text || ''), lines = all.split('\n').map(l => l.trim()).filter(Boolean);
  const found = [...all.matchAll(/(?:사업|과업|용역|계약|수행)\s*(?:수행\s*)?기간\s*[:：]\s*([^\n]{4,60})/g)].map(m => m[1]);
  lines.forEach((l, i) => { if (/^(?:사업|과업|용역|계약|수행)\s*기간$/.test(l) && lines[i + 1]) found.push(lines[i + 1]); });
  const raw = found.find(v => /\d/.test(v) && !/년\s*월\s*일/.test(v));
  return periodClean(raw).slice(0, 60);
}
const FIELD_LABEL = { ceo: '대표자(선택한 인력 중 대표이사 없음)', founded: '설립년도', finance: '재무 현황(자본금·매출액·순이익)', age: '연령', phone: '휴대전화', email: '이메일', certificates: '자격증', education: '학력', educationGraduate: '학력', careerYears: '해당분야 근무경력', career: '경력(채울 실적 없음)', department: '소속', position: '직위', amount: '계약금액', client: '발주처', period: '사업기간', taskName: '사업명', participation: '참여구분', participationPeriod: '사업참여기간', capability: '주요업무 수행능력', role: '담당업무', description: '사업개요', ceo: '대표자(선택한 인력 중 대표이사 없음)', 'co:founded': '회사 설립일', 'co:corpNo': '법인등록번호', 'co:bizNo': '사업자등록번호', 'co:bizField': '사업분야', 'co:capital': '자본금', 'co:homepage': '홈페이지 주소', 'co:history': '주요연혁', 'co:address': '주소', 'co:phone': '전화번호', 'co:fax': 'FAX 번호', 'co:email': 'E-mail', 'co:orgchart': '회사 전체 조직도(자동으로 채우지 않음)' };
/** 채우지 못해 빈칸으로 둔 값을 사람별로 묶어 '확인할 것' 글로. */
export function checksOf(missing, staff, performance, notes) {
  const who = new Map([['company', '별지 3호 일반현황'], ...staff.map(p => [String(p.id), p.name]), ...performance.map(p => [String(p.id), p.taskName])]);
  const by = new Map();
  for (const m of missing || []) { const label = m.label || FIELD_LABEL[m.field]; if (!label) continue; const set = by.get(m.id) || new Set(); set.add(label); by.set(m.id, set); if (m.form) who.set(String(m.id), m.form); }
  // 같은 항목이 비어 있는 사람·실적은 한 줄로 묶는다('가나다 외 5명: 자격증').
  const groups = new Map();
  for (const [id, set] of by) { const key = String(id).startsWith('company') ? `${id}` : [...set].sort().join('|'); const g = groups.get(key) || { names: [], set }; g.names.push(who.get(String(id)) || '항목'); groups.set(key, g); }
  const out = [...groups.values()].map(g => `${g.names.length > 2 ? `${g.names.slice(0, 2).join(', ')} 외 ${g.names.length - 2}명` : g.names.join(', ')}: ${[...g.set].join(', ')} — 비워 두었습니다`);
  if (notes?.age) out.unshift('연령: 생년월일을 읽을 수 있는 권한(관리자)이 없거나 명부에 생년월일이 없어 비워 두었습니다.');
  if (notes?.phone) out.push('휴대전화: 명부에 없는 인원이 있어 비워 두었습니다.');
  return out;
}
/** 사람별 경력(그 사람 입사 후 연도의 회사 실적, 제안요청서와 비슷한 순). */
function projectsFor(person, works, plan) {
  const since = Number(String(person.hiredOn || '').slice(0, 4)) || 0;
  const role = plan.members?.[person.id]?.role || '';
  return works.filter(w => w?.taskName && (!since || !Number(w.year) || Number(w.year) >= since)).slice(0, 12)
    .map(w => ({ name: w.taskName, period: (periodText(w, 'month').replace(/\n/g, '').replace(/~/g, ' ~ ') || String(w.year || '').replace(/\D/g, '').slice(0, 4)), role, client: w.client || w.issuer || '' }));
}
/** 작성안: 화면이 보낸(편집한) 것이 있으면 그대로, 없으면 규칙 → Claude 순으로 만든다. */
async function buildPlan(form, { name, bytes, text = '', works }, { staff, performance }) {
  const given = sanitizeTeamPlan(json(form, 'plan', null), staff);
  if (given) {
    // 작성안을 만든 뒤 인력 선택이 바뀌었으면, 빠진 사람은 규칙 값으로 채운다.
    const missing = staff.filter(p => !given.members[p.id]);
    if (missing.length) given.members = { ...ruleTeamPlan(staff, [], { topic: given.topic }).members, ...given.members };
    return given;
  }
  const { unitSlots, unitNames } = orgLayout(bytes, { fileName: name });
  const topic = topicOf(name, text);
  let plan = ruleTeamPlan(staff, works, { unitSlots, unitNames, topic });
  if (staff.length && aiPlanEnabled() && form.get('ai') !== '0') {
    try {
      plan = await aiTeamPlan({ rfpText: text, staff, performance: works, base: plan, unitSlots, unitNames, topic });
    } catch {
      plan.notes = [...plan.notes, 'AI 작성안을 만들지 못해 규칙 기반 작성안을 썼습니다.'];
    }
  }
  return plan;
}

export const actions = {
  async status() { return { ai: { enabled: aiPlanEnabled() }, limits: { uploadBytes: MAX_UPLOAD }, formats: { fill: ['hwpx'], text: ['hwp', 'hwpx', 'pdf'] } }; },
  async analyze(form) {
    const { name, bytes } = await fileBytes(form, 'file');
    const analysis = analyzeHwpx(bytes, { fileName: name });
    const requirements = extractSubmissionRequirements(bytes, { fileName: name });
    const { text } = await extractText(name, bytes);
    return { analysis, requirements, projectName: projectNameOf(text, ''), recommendationText: text.slice(0, 10000), aiPlan: aiPlanEnabled(), evaluation: parseEvaluation(text) };
  },
  async fill(form, { staff, performance, pool = [], notes = null }) {
    const { name, bytes } = await fileBytes(form, 'file');
    const { text } = staff.length || performance.length ? await extractText(name, bytes) : { text: '' };
    // 사람별 주요 실적 후보: 회사 실적 중 이 제안요청서와 비슷한 순(없으면 선택한 실적).
    const similar = pool.length ? recommendForRfp({ name, body: text, performances: pool, staff: [] }).matches : [];
    const byId = new Map(pool.map(p => [p.id, p]));
    const works = similar.length ? similar.map(m => byId.get(m.id) || m).slice(0, 12) : performance;
    const plan = await buildPlan(form, { name, bytes, text, works }, { staff, performance });
    const projectName = String(form.get('projectName') || '').trim().slice(0, 150) || projectNameOf(text, name);
    const applied = applyTeamPlan(staff, plan).map(p => ({ ...p, projects: projectsFor(p, works, plan) }));
    const out = fillHwpx(bytes, { fileName: name, mappings: json(form, 'mappings', undefined), staff: applied, performance, team: plan, projectName, period: periodOf(text) });
    const { verification, missing: missingValues, ...rest } = out.report;
    const summary = { ...rest, checks: checksOf(missingValues, staff, performance, notes), sensitive: staff.some(p => p.age !== undefined || p.phone || p.email), verification: { matchedStaffIds: verification.matchedStaffIds, matchedPerformanceIds: verification.matchedPerformanceIds, missingStaffIds: verification.missingStaffIds, missingPerformanceIds: verification.missingPerformanceIds, checkedCells: verification.checkedCells, missingFields: verification.missingFields } };
    // 일부 인력·실적이 서식에 다 들어가지 않아도 파일은 내준다. 빠진 사람은 경고로 알린다.
    const missing = staff.filter(p => verification.missingStaffIds.includes(String(p.id))).map(p => p.name).filter(Boolean);
    if (missing.length) summary.warnings = [`서식에 자리가 없어 넣지 못한 인력: ${missing.slice(0, 10).join(', ')}${missing.length > 10 ? ` 외 ${missing.length - 10}명` : ''}. 한컴에서 행을 추가해 주세요.`, ...summary.warnings];
    return { fileName: out.fileName, report: summary, plan, downloadBlocked: false, dataBase64: form.get('preview') === '1' ? null : b64(out.bytes) };
  },
  // 조직도 설정 화면용: 채우기 전에 작성안(PM·부문·담당업무)만 만들어 돌려준다.
  async 'team-plan'(form, { staff, performance, pool = [] }) {
    const { name, bytes } = await fileBytes(form, 'file');
    if (!staff.length) throw new UserError('인력을 한 명 이상 선택하세요.');
    const form2 = new FormData(); form2.set('ai', form.get('ai') ?? '1');
    const { text } = await extractText(name, bytes);
    const similar = pool.length ? recommendForRfp({ name, body: text, performances: pool, staff: [] }).matches : [];
    const byId = new Map(pool.map(p => [p.id, p]));
    const works = similar.length ? similar.map(m => byId.get(m.id) || m).slice(0, 12) : performance;
    return { plan: await buildPlan(form2, { name, bytes, text, works }, { staff, performance }), ai: aiPlanEnabled() };
  },
  // 평가기준 분석: 화면이 보낸 평가요소(원문에서 읽은 것)로 우리 실적 전체를 채점하고 가장 높은 점수의 조합을 고른다.
  async evaluate(body, { pool = [] }) {
    if (!body || typeof body !== 'object' || !Array.isArray(body.criteria)) throw new UserError('평가요소가 필요합니다.');
    const criteria = sanitizeCriteria(body.criteria);
    const topic = topicOf(body.name, body.body);
    const { candidates, field } = buildCandidates(pool, topic, { ownNames: [String(body.name || '').replace(/\.(hwpx?|pdf)$/i, '').replace(/제안\s*요청서/g, '').trim(), projectNameOf(body.body, '')].filter(Boolean) });
    const selectedIds = selectBest(criteria, candidates, { cap: Math.min(30, Math.max(1, Number(body.cap) || 10)) });
    const result = scoreSelection(criteria, candidates, selectedIds);
    // 화면에 보낼 후보는 비슷한 것, 선택된 것, 금액이 큰 것 위주로 줄인다.
    const keep = new Set(selectedIds), rank = [...candidates].sort((a, b) => b.score - a.score || (b.amount || 0) - (a.amount || 0));
    const all = criteria.some(c => c.requireSimilar === false);
    const shown = rank.filter(c => keep.has(c.id) || c.similar || all).slice(0, 80);
    return { field, criteria, candidates: shown, selectedIds, result, explanation: explain(criteria, result, { totalPoints: Number(body.totalPoints) || null }) };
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
  // ── 제안요청서 서식 자동 작성(FILL 엔진). 채우기 자체는 화면(브라우저)에서 하고, 서버는 기준 데이터와 Claude만 맡는다.
  async 'fill-base'(_input, { base }) {
    return { ...base, ai: { enabled: fillAiEnabled(), model: FILL_MODEL } };
  },
  async 'fill-import'(form, { db }) {
    const { name, bytes } = await fileBytes(form, 'file');
    if (!/\.xlsx$/i.test(name)) throw new UserError('엑셀(.xlsx) 파일을 올려 주세요. 구글 시트는 [파일 → 다운로드 → Microsoft Excel]로 받을 수 있어요.');
    let parsed;
    try { parsed = await readBaseWorkbook(bytes); } catch { throw new UserError('엑셀 파일을 읽지 못했어요.'); }
    if (!Object.keys(parsed.found).length) throw new UserError(`가져올 탭이 없어요. ${parsed.skipped.join(' · ')}`);
    try { return { saved: await saveBaseData(db, parsed.found, { source: name }), skipped: parsed.skipped }; }
    catch (e) { throw new UserError(e.message, e.status || 503); }
  },
  async 'fill-plan'(body, { base }) {
    if (!body || typeof body !== 'object') throw new UserError('요청이 올바르지 않아요.');
    try { return await aiPlanTeam(base, body); } catch (e) { throw new UserError(`AI 팀 구성 실패: ${String(e.message || '').slice(0, 120)}`, 502); }
  },
  async 'fill-perf'(body, { base }) {
    if (!body || typeof body !== 'object') throw new UserError('요청이 올바르지 않아요.');
    try { return await aiPickPerf(base, body); } catch (e) { throw new UserError(`유사실적 고르기 실패: ${String(e.message || '').slice(0, 120)}`, 502); }
  },
  async 'fill-ai'(body, { base }) {
    if (!body || typeof body !== 'object') throw new UserError('요청이 올바르지 않아요.');
    try { return await aiFillChunk(base, body); } catch (e) { throw new UserError(`AI 채우기 실패: ${String(e.message || '').slice(0, 120)}`, 502); }
  },
  async 'fill-log'(body) {
    return { ok: true, fileName: String(body?.fileName || '').slice(0, 200), cells: Math.max(0, Number(body?.cells) || 0), team: Math.max(0, Number(body?.team) || 0), ai: Boolean(body?.ai) };
  },
  async documents(body) { return { items: evaluateDocuments(body?.items) }; },
  // 세부계획안: 뼈대 HWPX(그림 뺀 것)의 문단을 뽑고(plan-units), 묶음마다 Claude가 다시 쓰고(plan-write), 한 번에 적용(plan-apply).
  async 'plan-units'(form) {
    const { name, bytes } = await fileBytes(form, 'file');
    if (!/\.hwpx$/i.test(name)) throw new UserError('세부계획안 양식은 HWPX(또는 화면에서 HWPX로 바꾼 HWP)만 쓸 수 있습니다.');
    const units = planUnits(bytes, { fileName: name });
    if (!units.length) throw new UserError('양식에서 글이 있는 문단을 찾지 못했습니다.');
    // 제안요청서 글은 화면이 'text'로 먼저 뽑아 rfpText로 보낸다(큰 문서도 4MB 한도 안에서 다루려고).
    const rfpText = String(form.get('rfpText') || '').slice(0, PLAN_RFP_CHARS);
    return { units, chunks: chunkUnits(units).map(chunk => chunk.map(u => u.id)), outline: outlineOf(units), rfpText, ai: aiPlanEnabled(), modes: PLAN_MODES };
  },
  async 'plan-write'(body) {
    const b = body && typeof body === 'object' ? body : {};
    return writePlanChunk({ mode: b.mode, topic: b.topic, direction: b.direction, rfpText: b.rfpText, outline: b.outline, units: b.units, part: b.part });
  },
  async 'plan-apply'(form) {
    const { name, bytes } = await fileBytes(form, 'file');
    const out = applyPlan(bytes, json(form, 'replacements', []), { fileName: name });
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const title = String(form.get('title') || '').replace(/[\\/:*?"<>|]/g, '').trim().slice(0, 60);
    return { fileName: `${title || name.replace(/(_변환)?\.hwpx$/i, '')}_세부계획안_${stamp}.hwpx`, report: out.report, dataBase64: b64(out.bytes) };
  },
};
export const FORM_ACTIONS = new Set(['fill-import', 'analyze', 'fill', 'team-plan', 'text', 'compare', 'certificate', 'plan-units', 'plan-apply']);
