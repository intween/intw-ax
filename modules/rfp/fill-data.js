/**
 * 제안요청서 서식 자동 작성(FILL 엔진)의 서버 쪽.
 * - 기준 데이터: 회사정보·재무현황·투입인력·인력이력·회사연혁(p2_rfp_basedata) + 통합명부(p2_people) + 실적증빙리스트(p2_performance)
 * - 엑셀(★과업 DB를 xlsx로 내려받은 파일) 가져오기
 * - Claude(Opus 5.5): 투입팀 구성, 남은 빈칸 채우기. 프롬프트는 원본(AI_RULES·PLAN_TASK) 그대로.
 *   단, 포털 규칙에 따라 Claude에는 사람 이름 대신 S1, S2… 번호를 보내고, 생년월일·나이·연락처·이메일은 보내지 않는다.
 *   돌아온 글의 번호는 서버에서 이름으로 되돌린다.
 */
import Anthropic from '@anthropic-ai/sdk';

export const FILL_MODEL = 'claude-opus-5-5';
export const fillAiEnabled = (env = process.env) => Boolean(env.ANTHROPIC_API_KEY);

/* ───── 기준 데이터 구조 (원본 Code.gs 상수) ───── */
export const BASE_COLS = {
  회사정보: ['항목', '값', '메모'],
  재무현황: ['연도', '자산총계', '부채총계', '자본총계', '유동자산', '유동부채', '비유동부채', '매출액', '매출원가', '영업이익', '당기순이익', '자본금', '메모'],
  투입인력: ['성명', '구분', '생년월일', '직위', '주요경력', '경력기간', '최종학위/자격', 'PM후보', '전문분야', '기술자등급', '최종학교', '전공', '졸업년월', '해당분야경력시작', '입사일', '재직'],
  인력이력: ['성명', '구분', '시작', '종료', '내용', '세부내용', '담당업무', '발주처', '출처'],
  회사연혁: ['연도', '분야', '내용', '발주기관', '비고'],
};
export const BASE_KINDS = Object.keys(BASE_COLS);
const HEADER_HINT = { 회사정보: '항목', 재무현황: '연도', 투입인력: '성명', 인력이력: '성명', 회사연혁: '연도' };
const RRN = /\d{6}\s*-\s*[1-4]\d{6}/;
const MAX_ROWS = 3000;

const str = v => (v == null ? '' : String(v)).trim();

/** 엑셀 한 칸의 표시값(글자). 수식은 결과값, 날짜는 YYYY-MM-DD. */
function cellText(cell) {
  const v = cell?.value;
  if (v == null) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    if ('result' in v) return v.result instanceof Date ? v.result.toISOString().slice(0, 10) : str(v.result);
    if (Array.isArray(v.richText)) return v.richText.map(t => t.text).join('').trim();
    if ('text' in v) return str(v.text);
    return '';
  }
  return str(v);
}

/** 한 종류의 행을 정리: 정해진 열만 남기고, 주민번호 형태 값은 지운다. */
export function cleanRows(kind, rows) {
  const cols = BASE_COLS[kind];
  let out = (rows || []).map(r => Object.fromEntries(cols.map(c => {
    let v = str(r?.[c]).slice(0, 2000);
    if (RRN.test(v)) v = '';
    return [c, v];
  }))).filter(r => str(r[cols[0]]));
  if (kind === '회사정보') out = out.filter(r => !/주민/.test(r['항목']));
  if (kind === '재무현황') {
    out = out.filter(r => /^\d{4}$/.test(r['연도'])).map(r => Object.fromEntries(cols.map(c => [c, c === '메모' || c === '연도' ? r[c] : r[c].replace(/[,\s원]/g, '')])))
      .sort((a, b) => a['연도'].localeCompare(b['연도']));
  }
  return out.slice(0, MAX_ROWS);
}

/** ★과업 DB(xlsx)에서 회사정보·재무현황·투입인력·인력이력·회사연혁 탭을 읽는다. 탭 이름이 정확히 같아야 한다. */
export async function readBaseWorkbook(bytes) {
  const { default: ExcelJS } = await import('exceljs');
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(bytes);
  const found = {}, skipped = [];
  for (const kind of BASE_KINDS) {
    const sheet = book.worksheets.find(s => s.name.replace(/\s/g, '') === kind);
    if (!sheet) { skipped.push(`${kind} 탭이 없어요`); continue; }
    let header = null, headNo = 0;
    const rows = [];
    sheet.eachRow({ includeEmpty: false }, (row, no) => {
      const vals = []; row.eachCell({ includeEmpty: true }, (cell, col) => { vals[col] = cellText(cell); });
      if (!header) {
        if (no <= 20 && vals.includes(HEADER_HINT[kind])) { header = vals; headNo = no; }
        return;
      }
      if (no <= headNo || rows.length > MAX_ROWS) return;
      const o = {}; header.forEach((h, i) => { if (h && BASE_COLS[kind].includes(h)) o[h] = vals[i] ?? ''; });
      rows.push(o);
    });
    if (!header) { skipped.push(`${kind} 탭에서 머리글(${HEADER_HINT[kind]})을 찾지 못했어요`); continue; }
    found[kind] = cleanRows(kind, rows);
  }
  return { found, skipped };
}

export async function saveBaseData(db, found, { by = '', source = '' } = {}) {
  const now = new Date().toISOString();
  const rows = Object.entries(found).map(([kind, list]) => ({ kind, rows: cleanRows(kind, list), source: String(source).slice(0, 200), updated_at: now, updated_by: String(by).slice(0, 200) }));
  if (!rows.length) return [];
  const { error } = await db.from('p2_rfp_basedata').upsert(rows, { onConflict: 'kind' });
  if (error) throw Object.assign(new Error('기준 데이터를 저장하지 못했어요. 관리자 권한을 확인해 주세요.'), { status: 403 });
  return rows.map(r => ({ kind: r.kind, count: r.rows.length }));
}

async function readAll(db, table, columns, key, filter) {
  const out = [];
  for (;;) {
    let q = db.from(table).select(columns).order(key).limit(500);
    if (filter) q = filter(q);
    if (out.length) q = q.gt(key, out.at(-1)[key]);
    const { data, error } = await q;
    if (error) return { rows: out, error };
    out.push(...data);
    if (data.length < 500 || out.length > 5000) return { rows: out };
  }
}

const RANK = ['대표이사', '대표', '부사장', '전무', '상무', '이사', '본부장', '실장', '센터장', '부장', '차장', '팀장'];
const ymd = v => str(v).replace(/-/g, '.');

/**
 * 화면(FILL 엔진)이 쓰는 기준 데이터. 원본 시트의 열 이름(한글) 그대로 돌려준다.
 * 관리자가 아니면 p2_rfp_basedata를 못 읽으므로(생년월일 보호) 명부·실적에서 만든 기본값을 쓴다.
 */
export async function loadBaseData(db, { company = null } = {}) {
  const [base, people, perf] = await Promise.all([
    db.from('p2_rfp_basedata').select('kind,rows,updated_at,source').then(r => r, () => ({ data: null, error: true })),
    readAll(db, 'p2_people', 'employee_id,name,department,position,employment_status,hired_on,employment_period,education_school,education_major,education_degree,education_graduated', 'employee_id', q => q.eq('employment_status', '재직')),
    readAll(db, 'p2_performance', 'record_key,title,client,issuer,evidence_status,department,year,amount,contract_on,contract_period,note', 'record_key'),
  ]);
  const byKind = Object.fromEntries((base.data || []).map(r => [r.kind, r]));
  const rowsOf = k => (byKind[k]?.rows || []);
  const warn = [], info = {};
  for (const k of BASE_KINDS) info[k] = { count: rowsOf(k).length, updatedAt: byKind[k]?.updated_at || null, source: byKind[k]?.source || '' };

  const roster = people.rows.map(p => ({ 상태: p.employment_status || '', 부서: p.department || '', 이름: p.name || '', 직위: p.position || '', 생년월일: '',
    '최종학력-학교': p.education_school || '', '최종학력-전공': p.education_major || '', '최종학력-학위': p.education_degree || '', '최종학력-졸업년월': p.education_graduated || '',
    이메일: '', 입사년월일: ymd(p.hired_on), 경력기간: p.employment_period || '', 비고: '' })).filter(r => r['이름']);
  const perfRows = perf.rows.map(p => ({ 순번: p.record_key, '실적증명 발급 상태': p.evidence_status || '', 사업부서: p.department || '', 연도: str(p.year), 과업명: p.title || '',
    '용역 개요': p.note || '', 발급기관: p.issuer || p.client || '', 금액: str(p.amount), 계약일자: str(p.contract_on), 계약기간: p.contract_period || '' })).filter(r => r['과업명']);
  if (people.error) warn.push('통합명부(인력 명부)를 읽지 못했어요.');
  if (perf.error) warn.push('실적증빙리스트(실적)를 읽지 못했어요.');

  let co = rowsOf('회사정보'), staff = rowsOf('투입인력'), chist = rowsOf('회사연혁');
  const derived = [];
  if (!co.length) {
    const c = company || {};
    co = [['상호', c.name || '주식회사 인트윈'], ['대표자', c.ceo || ''], ['주소', c.address || '']].filter(([, v]) => v).map(([항목, 값]) => ({ 항목, 값, 메모: '증명서 회사 설정에서 가져옴' }));
    derived.push('회사정보');
  }
  if (!staff.length) {
    staff = roster.map(r => ({ 성명: r['이름'], 구분: '', 생년월일: '', 직위: r['직위'], 주요경력: '', 경력기간: '', '최종학위/자격': r['최종학력-학위'],
      PM후보: RANK.includes(r['직위']) ? 'Y' : '', 전문분야: '', 기술자등급: '', 최종학교: r['최종학력-학교'], 전공: r['최종학력-전공'], 졸업년월: r['최종학력-졸업년월'],
      해당분야경력시작: '', 입사일: r['입사년월일'], 재직: 'Y' }));
    derived.push('투입인력');
  }
  if (!chist.length) {
    chist = perfRows.filter(r => /^\d{4}$/.test(r['연도'])).map(r => ({ 연도: r['연도'], 분야: '', 내용: r['과업명'], 발주기관: r['발급기관'], 비고: '실적에서 만듦' }));
    derived.push('회사연혁');
  }
  // 종업원수: 회사정보에 없으면 명부 재직자 수
  if (!co.some(r => r['항목'] === '종업원수' && str(r['값'])) && roster.length) co = [...co.filter(r => r['항목'] !== '종업원수'), { 항목: '종업원수', 값: String(roster.length), 메모: '인력 명부 재직자 수' }];
  // 명부로 만든 투입인력: 생년월일은 관리자만 읽을 수 있는 p2_people_private에서 보충(못 읽으면 비워 둠). 화면 채우기에만 쓰고 Claude에는 보내지 않는다.
  if (derived.includes('투입인력') && people.rows.length) {
    const { data: priv } = await db.from('p2_people_private').select('employee_id,birth_date').in('employee_id', people.rows.map(p => p.employee_id)).then(r => r, () => ({ data: null }));
    const byName = new Map(people.rows.map(p => [p.name, p.employee_id])), birth = new Map((priv || []).map(r => [r.employee_id, r.birth_date]));
    staff = staff.map(s => ({ ...s, 생년월일: ymd(birth.get(byName.get(s['성명'])) || '') }));
  }
  if (derived.length) warn.push(`기준 데이터에 ${derived.join('·')}이(가) 없어 명부·실적으로 대신 채웠어요. 정확도를 높이려면 [기준 데이터]에서 ★과업 DB 엑셀을 올려 주세요.`);
  return { co, fin: rowsOf('재무현황'), staff, hist: rowsOf('인력이력'), chist, roster, perf: perfRows, info, derived, warn, canRead: Boolean(base.data && !base.error) };
}

/* ───── Claude ───── */
const AI_RULES = [
  '당신은 ㈜인트윈의 공공입찰 제안요청서 서식(별지)을 채우는 담당자입니다.',
  '아래 [회사 데이터]와 [과업 문맥]만 근거로, 사용자가 보낸 표의 빈칸(__ 로 표시)에 들어갈 내용을 정합니다.',
  '',
  '반드시 지킬 것',
  '1. 데이터에 없는 사실(숫자, 날짜, 이름, 학교, 금액, 실적, 수상, 인증)은 절대 지어내지 마세요. 모르면 그 칸은 비워 두고 notes에 "무엇이 없어 비웠는지" 적으세요.',
  '2. 이미 글자가 있는 칸은 바꾸지 마세요. __ 칸만 채웁니다. __(예시 "…") 칸은 서식의 예시 글자(00부문 00담당 등)가 있던 칸이니 예시 모양을 따라 실제 값으로 씁니다(예: "PM/ 행사운영 총괄"). 데이터가 없으면 비워 두세요.',
  '3. 채우지 말 것: 서명·날인(인) 칸, 입찰금액·제안금액·가격 칸, 주민등록번호 칸, 발주처 담당자 연락처, 체크(○/V) 표시만 하는 칸.',
  '4. 유의사항: 표마다 붙은 "표 위 설명"·"표 아래 유의사항"(주) 1. 2. / ※ / 1) 2))을 먼저 읽고 그대로 따르세요. 예) "본 과업 관련 주요경력만 기재" → 과업과 관련된 경력만, "최근 3년" → 그 기간만, "해당사항 없으면 해당 없음 표기" → 데이터에 처분 이력이 없으면 "해당 없음", "단위: 천원" → 그 단위로 버림, "실제 투입 가능한 인력" → [이번 과업 투입팀]만. 따른 유의사항 중 사람이 확인할 것(증빙 첨부 등)은 notes에 짧게 남기세요.',
  '5. 참여인력(총괄표·조직도·개인별 이력·총책임자 경력): [이번 과업 투입팀]이 주어지면 그 사람들만, 정해진 역할·순서로 모든 서식에서 똑같이 씁니다(서식마다 다른 사람을 넣지 마세요). 개인별 경력 표에는 [인력이력]의 그 사람 사업수행 이력 중 이번 과업과 관련 깊은 것을 최근 순으로 넣고, 사업명·기간·발주처는 데이터 표기 그대로 씁니다. 주요경력(관련분야) 칸은 그 사람의 주요경력·전문분야·이력 범위 안에서 이번 과업에 맞게 1~2줄로 다듬습니다. 나이·해당분야 경력·근속은 [투입인력 풀]에 계산된 값을 그대로 쓰고, 학력·기술자등급도 풀의 값을 씁니다. 참여기간은 과업 문맥의 사업기간(없으면 "계약체결일 ~ 사업 종료일"), 참여율은 팀 구성에 정해진 값을 씁니다. 주민등록번호 칸은 비웁니다.',
  '6. 회사 연혁 표: [회사연혁]에서 이번 과업과 분야·내용이 가까운 것을 고르고 최신 연도부터 넣습니다. 표에 연도 머리글 행(예: "2026년")이 있으면 그 연도 아래 행에, 연도 칸이 따로 있으면 연도 칸에 씁니다. 형식은 표에 이미 적힌 예시를 따르고, 예시가 없으면 "[분야] 내용 (발주기관)". 관련 연혁이 적으면 회사 대표 연혁으로 채우되 지어내지 마세요.',
  '7. 실적 표: [실적증빙리스트]에서 과업 문맥과 관련 깊은 것을 고르고, 서식 조건(최근 N년 등)을 지키세요. 과업명·발주기관·기간은 리스트 표기 그대로, 금액은 표 단위(원·천원·백만원)로 나누고 소수점 이하는 버림. 행이 모자라면 중요한 순으로 넣고 notes에 남긴 건수를 적으세요.',
  '8. 재무·경영상태 표: [재무현황] 원 단위를 표 단위에 맞춰 버림. 총자산=자산총계, 자기자본=자본총계, 고정부채=비유동부채. 비율은 소수 둘째 자리까지. "재정상태"·"신용등급" 칸은 회사정보의 신용평가등급.',
  '9. 서술형 칸(제안 개요·추진 방향 등): 과업 문맥의 목적·범위·내용을 근거로 간결한 개조식으로 쓰되, 과업에 없는 추가 약속이나 수치는 넣지 마세요. 줄바꿈은 \\n.',
  '10. 날짜 형식은 표에 이미 있는 형식을 따르고, 없으면 2026. 12. 처럼 씁니다.',
  '11. 행이 모자랄 때: 사람·실적·연혁처럼 같은 모양의 행이 반복되는 표에서 넣을 것이 빈 행보다 많으면 "adds"로 행 추가를 요청할 수 있어요. {"t":"표ID","after":본뜰 마지막 데이터 행 번호,"n":추가할 행 수} — 한 표에 한 번만. 추가된 행은 after+1 부터 번호가 붙고, 그 아래 기존 행(합계 등)은 n만큼 번호가 밀립니다. fills의 행 번호는 행을 추가한 뒤 기준으로 쓰세요. 합계 행 위에 넣어야 하면 합계 바로 위 행을 after로 고르세요.',
  // 이식 가이드 10-2의 보강 권장 3줄
  '12. 이미 기준 데이터로 채워진 칸이 있으면 그 값과 같은 사람·같은 표기를 유지하세요.',
  '13. 실적 표의 금액 조건(N억원 이상)은 공동수행이면 총계약금액 기준, 완료 조건이 있으면 계약기간이 끝난 사업만.',
  '14. 공동수급(해당 시) 서식, 대리인 칸, 가격·사업비 칸은 채우지 마세요.',
  '15. 칸 크기: 빈칸이 __(약 N자)로 표시되면 그 칸에 들어가는 대략의 글자 수입니다. 넘기지 말고 줄여 쓰세요(넘치면 표가 늘어나 서식이 다음 쪽으로 밀립니다). [좁은 칸·쓰지 말 것]은 조직도 상자 사이 간격 같은 칸이니 절대 쓰지 마세요.',
  '',
  '개인정보 보호: 사람은 이름 대신 S1, S2 같은 번호로 표시됩니다. 사람을 써야 하는 칸에는 그 번호를 그대로 쓰세요(시스템이 이름으로 바꿉니다). 생년월일·나이·연락처는 받지 않으므로 그런 칸은 비워 두세요.',
  '',
  '출력: 아래 JSON 하나만 출력하세요.',
  '{"adds":[{"t":"표ID","after":행번호,"n":개수}],"fills":[{"t":"표ID","r":행번호,"c":열번호,"v":"넣을 글자"}],"notes":["확인이 필요한 점"]}',
].join('\n');

const PLAN_TASK = [
  '[요청] 서식을 채우기 전에, 이번 과업에 투입할 팀을 정해 주세요. 표는 채우지 말고 팀 구성 JSON만 출력합니다.',
  '규칙',
  '- 사업총괄책임자(PM)는 [투입인력 풀]에서 "PM후보"인 사람 중 이번 과업과 가장 관련 깊은 [인력이력]·전문분야를 가진 1명. (지정 PM이 주어지면 그 사람)',
  '- PM을 뺀 참여인력은 최소 5명(문맥·서식에서 인원을 정해 주면 그 수, 상한 8명). 과업 업무(예: 공간조성·창업교육·홍보마케팅·콘텐츠제작·행사운영·행정정산)를 분야로 나누고, 각 분야에 전문분야·이력이 맞는 사람을 배정. PM후보지만 PM이 아닌 사람도 대외협력·분야 책임자로 넣을 수 있어요.',
  '- 풀에 있는 재직자만. 이력이 전혀 안 맞는 사람보다 관련 이력이 있는 사람을 우선하고, 직위가 높은 사람을 분야 책임자로.',
  '- 참여율(%)은 역할에 맞게 제안(PM 60~100, 대외협력·총괄 10~30, 분야 책임 30~60, 실무 40~100). 과업 문맥에 기준이 있으면 그것을 따름.',
  '- 서식 구분명(예: 책임연구원/연구원/연구보조원, 사업총괄/분야 책임자/분야)에 맞출 수 있게 grade도 정해 주세요: 직위·경력 기준 책임(팀장급 이상·경력 7년 이상) / 연구원 / 보조(경력 2년 미만).',
  '- name에는 사람 번호(S1 등)를 씁니다.',
  '출력 JSON만:',
  '{"pm":{"name":"","role":"사업총괄책임자(PM)","rate":"70%","reason":"선정 이유 한 줄"},"members":[{"name":"","role":"맡을 분야·역할 (예: 창업교육 부문 책임)","field":"분야","grade":"책임|연구원|보조","rate":"40%","duty":"이번 과업에서 할 일 한 줄","reason":"관련 이력 한 줄"}],"divisions":["분야1","분야2"],"notes":[""]}',
].join('\n');

const FILL_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['adds', 'fills', 'notes'],
  properties: {
    adds: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['t', 'after', 'n'], properties: { t: { type: 'string' }, after: { type: 'integer' }, n: { type: 'integer' } } } },
    fills: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['t', 'r', 'c', 'v'], properties: { t: { type: 'string' }, r: { type: 'integer' }, c: { type: 'integer' }, v: { type: 'string' } } } },
    notes: { type: 'array', items: { type: 'string' } },
  },
};
const MEMBER = { type: 'object', additionalProperties: false, required: ['name', 'role', 'field', 'grade', 'rate', 'duty', 'reason'],
  properties: { name: { type: 'string' }, role: { type: 'string' }, field: { type: 'string' }, grade: { type: 'string' }, rate: { type: 'string' }, duty: { type: 'string' }, reason: { type: 'string' } } };
const PLAN_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['pm', 'members', 'divisions', 'notes'],
  properties: { pm: MEMBER, members: { type: 'array', items: MEMBER }, divisions: { type: 'array', items: { type: 'string' } }, notes: { type: 'array', items: { type: 'string' } } },
};

/** 사람 이름 ↔ S번호. 긴 이름부터 바꿔 '김민'이 '김민수'를 먼저 바꾸는 일을 막는다. */
export function makeAlias(data) {
  const names = [];
  const add = n => { n = str(n); if (n.length >= 2 && !names.includes(n)) names.push(n); };
  (data.staff || []).forEach(s => add(s['성명']));
  (data.roster || []).forEach(r => add(r['이름']));
  (data.hist || []).forEach(h => add(h['성명']));
  (data.co || []).forEach(r => { if (/대표자$|담당자$/.test(str(r['항목']))) add(r['값']); });
  const code = new Map(names.map((n, i) => [n, `S${i + 1}`])), back = new Map(names.map((n, i) => [`S${i + 1}`, n]));
  const order = [...names].sort((a, b) => b.length - a.length);
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = order.length ? new RegExp(order.map(esc).join('|'), 'g') : null;
  // 생년월일(투입인력 풀 값)은 어떤 표기든 지운다: 1990.03.01 · 1990-03-01 · 1990년 3월 1일 · 생년월 1990.03
  const births = [...new Set((data.staff || []).map(s => str(s['생년월일']).match(/(19\d{2}|200\d)\D{1,3}(\d{1,2})(?:\D{1,3}(\d{1,2}))?/)).filter(Boolean)
    .map(([, y, m, d]) => `${y}\\s*[.\\-/년]\\s*0?${+m}(?!\\d)(?:\\s*[.\\-/월]\\s*${d ? '0?' + +d + '(?!\\d)' : '\\d{1,2}'}\\s*일?)?`))];
  const birthRe = births.length ? new RegExp(births.join('|'), 'g') : null;
  return {
    code, back,
    hide(text) {
      let t = String(text ?? '');
      if (re) t = t.replace(re, m => code.get(m));
      if (birthRe) t = t.replace(birthRe, '[생년월일]');
      return t.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[이메일]').replace(/01[016789][-\s.]?\d{3,4}[-\s.]?\d{4}/g, '[휴대전화]')
        .replace(/(19|20)\d{2}\s*[.\-년]\s*\d{1,2}\s*[.\-월]\s*\d{1,2}\s*일?(?=\s*\(?\s*만)/g, '[생년월일]').replace(/만\s*\d{1,3}\s*세/g, '만 N세');
    },
    show(text) { return String(text ?? '').replace(/\bS(\d{1,3})(?!\d)/g, (m) => back.get(m) ?? m); },
  };
}

const span = (from, to) => {
  const m = str(from).match(/(\d{4})\D+(\d{1,2})/); if (!m) return '';
  const months = (to.getFullYear() - +m[1]) * 12 + (to.getMonth() + 1 - +m[2]);
  if (months < 0) return '';
  return (Math.floor(months / 12) ? Math.floor(months / 12) + '년 ' : '') + (months % 12) + '개월';
};
const cell = v => (str(v) || '-').replace(/\s*\n\s*/g, ' ');

/** [회사 데이터] 블록 (원본 aiData_와 같은 모양, 이름은 번호로·생년월일·나이 없음). */
export function companyBlock(data, alias, today = new Date()) {
  const out = ['[회사정보]'];
  (data.co || []).forEach(r => { if (str(r['값']) && !/생년월일|주민/.test(r['항목'])) out.push(`${r['항목']}: ${r['값']}`); });
  out.push('\n[재무현황 · 원 단위]');
  const fc = BASE_COLS.재무현황.filter(c => c !== '메모');
  out.push(fc.join(' | '));
  (data.fin || []).forEach(r => out.push(fc.map(c => cell(r[c])).join(' | ')));
  out.push(`\n[투입인력 풀] (오늘 ${today.toISOString().slice(0, 10)} 기준으로 계산한 경력·근속 포함, 생년월일·나이는 보내지 않음)`);
  out.push('번호 | PM후보 | 직위 | 전문분야 | 주요경력 | 해당분야경력(시작~오늘) | 제안사 근속(입사~오늘) | 기술자등급 | 최종학교 | 전공 | 졸업 | 최종학위/자격');
  (data.staff || []).filter(r => str(r['재직'] || 'Y').toUpperCase() !== 'N').forEach(r => {
    const career = r['해당분야경력시작'] ? `${span(r['해당분야경력시작'], today)} (${r['해당분야경력시작']}~)` : (r['경력기간'] ? `${r['경력기간']} (서류 기재값)` : '');
    const tenure = r['입사일'] ? `${span(r['입사일'], today)} (${r['입사일']}~)` : '';
    out.push([r['성명'], r['PM후보'] === 'Y' ? 'PM후보' : '', r['직위'], r['전문분야'], r['주요경력'], career, tenure, r['기술자등급'], r['최종학교'], r['전공'], r['졸업년월'], r['최종학위/자격']].map(cell).join(' | '));
  });
  out.push('\n[인력이력] 번호 | 구분 | 시작 | 종료 | 내용 | 세부내용 | 담당업무 | 발주처');
  (data.hist || []).forEach(r => out.push(BASE_COLS.인력이력.slice(0, 8).map(c => cell(r[c])).join(' | ')));
  out.push('\n[회사연혁] 연도 | 분야 | 내용 | 발주기관');
  (data.chist || []).forEach(r => out.push([r['연도'], r['분야'], r['내용'], r['발주기관']].map(cell).join(' | ')));
  out.push('\n[통합명부 · 재직자] 번호 | 직위 | 부서 | 최종학교 | 전공 | 학위 | 졸업 | 입사일');
  (data.roster || []).forEach(r => out.push([r['이름'], r['직위'], r['부서'], r['최종학력-학교'], r['최종학력-전공'], r['최종학력-학위'], r['최종학력-졸업년월'], r['입사년월일']].map(cell).join(' | ')));
  out.push('\n[실적증빙리스트] 순번 | 연도 | 과업명 | 용역개요 | 발주기관 | 금액(원) | 계약기간 | 실적증명 발급상태');
  (data.perf || []).forEach(r => out.push([r['순번'], r['연도'], r['과업명'], str(r['용역 개요']).replace(/\s+/g, ' ').slice(0, 90), r['발급기관'], r['금액'], r['계약기간'] || r['계약일자'], r['실적증명 발급 상태']].map(cell).join(' | ')));
  return alias.hide(out.join('\n'));
}

function ctxText(req) {
  const m = req?.meta || {};
  return `[과업 문맥]\n과업명: ${str(m['과업명']) || '-'}\n발주기관: ${str(m['발주기관']) || '-'}\n작성일자: ${str(m['작성일자']) || '-'}\n\n${String(req?.context || '').slice(0, 16000)}`;
}
export function teamText(team) {
  if (!team?.pm?.name) return '';
  const L = ['[이번 과업 투입팀 — 모든 서식에서 이 사람들만, 이 순서·역할로]'];
  L.push(`PM(사업총괄책임자): ${team.pm.name} · 참여율 ${team.pm.rate || '-'}${team.pm.role ? ' · ' + team.pm.role : ''}`);
  (team.members || []).forEach((x, i) => L.push(`${i + 1}. ${x.name} · ${x.role || ''} · 분야 ${x.field || '-'} · 등급 ${x.grade || '-'} · 참여율 ${x.rate || '-'} · 할 일: ${x.duty || '-'}`));
  if (team.divisions?.length) L.push('조직도 부문: ' + team.divisions.join(', '));
  return L.join('\n');
}

const usageOf = u => ({ input: u?.input_tokens || 0, output: u?.output_tokens || 0, cacheRead: u?.cache_read_input_tokens || 0, cacheWrite: u?.cache_creation_input_tokens || 0 });

async function callClaude({ system, user, schema, maxTokens, client, env }) {
  const anthropic = client ?? new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, timeout: 280_000, maxRetries: 1 });
  const stream = anthropic.beta.messages.stream({
    model: FILL_MODEL, max_tokens: maxTokens,
    betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
    output_config: { effort: 'low', format: { type: 'json_schema', schema } },
    system, messages: [{ role: 'user', content: user }],
  });
  const res = await stream.finalMessage();
  if (res.stop_reason === 'refusal') throw new Error('AI가 이 요청을 처리하지 않았어요.');
  const text = res.content.filter(b => b.type === 'text').map(b => b.text).join('');
  const m = text.replace(/^```(?:json)?\s*|\s*```$/g, '').match(/\{[\s\S]*\}/);
  if (!m) throw new Error('AI 답을 해석하지 못했어요.');
  return { json: JSON.parse(m[0]), usage: usageOf(res.usage), stop: res.stop_reason };
}

function systemOf(data, alias) {
  return [{ type: 'text', text: AI_RULES }, { type: 'text', text: '[회사 데이터]\n' + companyBlock(data, alias), cache_control: { type: 'ephemeral' } }];
}

/** 1단계: 투입팀 (원본 apiAiPlan). 풀 검증·중복 제거·지정 PM 강제. */
export async function aiPlanTeam(data, req, { client, env = process.env } = {}) {
  if (!client && !fillAiEnabled(env)) throw new Error('Claude API 키가 설정되지 않았어요.');
  const started = Date.now(), alias = makeAlias(data);
  const staff = (data.staff || []).filter(r => str(r['재직'] || 'Y').toUpperCase() !== 'N');
  const names = staff.map(r => r['성명']);
  const cands = staff.filter(r => r['PM후보'] === 'Y').map(r => alias.code.get(r['성명']));
  const fixed = req.pm && names.includes(req.pm) ? req.pm : '';
  const size = Math.min(8, Math.max(0, Number(req.size) || 0));
  const user = alias.hide(ctxText(req)) + '\n\n' + PLAN_TASK + '\nPM후보: ' + (cands.join(', ') || '(없음 — 풀 전체에서 고르기)')
    + (fixed ? `\n지정 PM: ${alias.code.get(fixed)} (반드시 이 사람)` : '') + (size ? `\n참여인력 수(PM 제외): ${size}명` : '');
  const r = await callClaude({ system: systemOf(data, alias), user, schema: PLAN_SCHEMA, maxTokens: 8000, client, env });
  const j = r.json, notes = (j.notes || []).filter(Boolean).map(n => alias.show(n));
  const nameOf = v => alias.show(str(v));
  const pm = { ...j.pm, name: nameOf(j.pm?.name) };
  if (!names.includes(pm.name)) throw new Error('AI가 고른 PM이 투입인력 풀에 없어요.');
  if (fixed && pm.name !== fixed) pm.name = fixed;
  const seen = new Set([pm.name]);
  const members = (j.members || []).map(x => ({ ...x, name: nameOf(x.name), role: alias.show(x.role), duty: alias.show(x.duty), reason: alias.show(x.reason) })).filter(x => {
    if (!x.name || seen.has(x.name)) return false;
    if (!names.includes(x.name)) { notes.push(`${x.name}은(는) 투입인력 풀에 없어 뺐어요.`); return false; }
    seen.add(x.name); return true;
  }).slice(0, 8);
  if (members.length < 5) notes.push(`참여인력이 ${members.length}명이에요 (PM 제외 5명 이상 권장) — 투입인력 풀에 사람을 더 등록해 주세요.`);
  pm.reason = alias.show(pm.reason); pm.role = pm.role || '사업총괄책임자(PM)'; pm.field = pm.field || '사업총괄';
  return { team: { pm, members, divisions: (j.divisions || []).map(String) }, notes, usage: r.usage, seconds: Math.round((Date.now() - started) / 1000) };
}

/** 2단계: 남은 빈칸 묶음 하나 (원본 apiAiFill의 묶음 1개 처리). 화면이 묶음마다 부른다. */
export async function aiFillChunk(data, req, { client, env = process.env } = {}) {
  if (!client && !fillAiEnabled(env)) throw new Error('Claude API 키가 설정되지 않았어요.');
  const chunk = String(req.chunk || '');
  if (!chunk.trim() || chunk.length > 30000) throw new Error('채울 표 묶음이 올바르지 않아요.');
  const started = Date.now(), alias = makeAlias(data);
  const team = alias.hide(teamText(req.team));
  const user = alias.hide(ctxText(req) + '\n\n') + team + '\n\n[채울 표]\n' + alias.hide(chunk) + '\n\n위 표의 __ 칸을 규칙대로 채운 JSON만 출력하세요.';
  const r = await callClaude({ system: systemOf(data, alias), user, schema: FILL_SCHEMA, maxTokens: 16000, client, env });
  const adds = [], fills = [], notes = [];
  (r.json.adds || []).forEach(a => { if (a && a.t != null && +a.n > 0) adds.push({ t: String(a.t), after: +a.after, n: Math.min(+a.n, 30) }); });
  (r.json.fills || []).forEach(f => {
    const v = alias.show(String(f.v ?? ''));
    if (!v.trim() || RRN.test(v) || /\[(생년월일|이메일|휴대전화)\]|만 N세/.test(v)) return;
    fills.push({ t: String(f.t), r: +f.r, c: +f.c, v });
  });
  (r.json.notes || []).forEach(n => { n = alias.show(n); if (n && !notes.includes(n)) notes.push(n); });
  if (r.stop === 'max_tokens') notes.push('내용이 길어 이 묶음은 일부만 채웠을 수 있어요.');
  return { adds, fills, notes, usage: r.usage, seconds: Math.round((Date.now() - started) / 1000) };
}

/* ───── 유사실적 고르기 (김신우: 실적은 제안요청서를 참고해 필요한 유사 실적으로 기재, 단순 키워드로 추가하지 않음) ───── */
const PERF_RULES = [
  '당신은 ㈜인트윈의 공공입찰 제안서 담당자입니다. 제안요청서의 「수행실적」 서식에 넣을 회사 실적을 고릅니다.',
  '1. 먼저 제안요청서에서 유사실적(유사용역·동일용역·관련 실적)을 어떻게 정의하는지 찾습니다: 평가기준표의 수행실적 항목, "유사용역 범위", "~ 실적에 한함", 최근 N년, 금액 하한, 완료 여부, 발주처 유형 등.',
  '2. 정의가 있으면 그 정의를 그대로 기준으로 삼고, 없으면 이번 과업의 핵심 업무(예: 축제·행사 대행 운영, 창업교육 운영, 홍보 콘텐츠 제작, 운영사무국)의 성격이 같은 사업만 유사실적으로 봅니다.',
  '3. 과업명이나 개요에 같은 단어가 들어 있다는 것만으로 고르지 마세요. 실제로 수행한 일의 성격(무엇을 운영·제작·대행했는지)과 규모가 이번 과업과 맞아야 합니다. 예) "축제 행사대행"이면 축제·행사 기획운영 실적은 유사, 같은 지역명이 들어간 교육 사업은 유사 아님.',
  '4. 실적증명 발급이 불가한 것, 조건(기간·금액·완료)에 안 맞는 것은 빼세요. 애매하면 빼고 notes에 적습니다.',
  '5. 가장 유사한 것부터 최대 15건, 순번(id)으로 답합니다. 유사한 실적이 적으면 적은 대로 답하고 억지로 채우지 마세요.',
  '출력: {"criteria":"제안요청서의 유사실적 기준 요약(근거 문구 포함, 한두 줄)","picks":[{"id":"순번","reason":"유사한 이유 한 줄"}],"notes":["확인할 점"]}',
].join('\n');
const PERF_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['criteria', 'picks', 'notes'],
  properties: {
    criteria: { type: 'string' },
    picks: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'reason'], properties: { id: { type: 'string' }, reason: { type: 'string' } } } },
    notes: { type: 'array', items: { type: 'string' } },
  },
};

export async function aiPickPerf(data, req, { client, env = process.env } = {}) {
  if (!client && !fillAiEnabled(env)) throw new Error('Claude API 키가 설정되지 않았어요.');
  const perf = (data.perf || []).filter(r => r['과업명'] && !/발급\s*불가/.test(r['실적증명 발급 상태'] || ''));
  if (!perf.length) return { criteria: '', picks: [], notes: ['실적이 없어요.'], usage: null };
  const started = Date.now(), alias = makeAlias(data);
  const list = ['순번 | 연도 | 과업명 | 용역개요 | 발주기관 | 금액(원) | 계약기간'];
  perf.forEach(r => list.push([r['순번'], r['연도'], r['과업명'], str(r['용역 개요']).replace(/\s+/g, ' ').slice(0, 120), r['발급기관'], r['금액'], r['계약기간'] || r['계약일자']].map(cell).join(' | ')));
  const user = alias.hide(`${ctxText(req)}\n\n[회사 실적 목록 · ${perf.length}건]\n${list.join('\n')}\n\n이번 제안요청서 기준으로 유사실적을 골라 JSON만 출력하세요.`);
  const r = await callClaude({ system: [{ type: 'text', text: PERF_RULES }], user, schema: PERF_SCHEMA, maxTokens: 8000, client, env });
  const ids = new Set(perf.map(x => String(x['순번'])));
  const seen = new Set();
  const picks = (r.json.picks || []).map(p => ({ id: String(p.id).trim(), reason: alias.show(p.reason) })).filter(p => ids.has(p.id) && !seen.has(p.id) && seen.add(p.id)).slice(0, 15);
  const title = new Map(perf.map(x => [String(x['순번']), x['과업명']]));
  return { criteria: alias.show(r.json.criteria), picks: picks.map(p => ({ ...p, title: title.get(p.id) })), notes: (r.json.notes || []).map(n => alias.show(n)).filter(Boolean), usage: r.usage, seconds: Math.round((Date.now() - started) / 1000) };
}
