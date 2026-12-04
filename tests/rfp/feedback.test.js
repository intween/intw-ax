// 김신우 매니저 피드백(1~9) 회귀 테스트. 합성 데이터만 쓴다.
import test from "node:test";
import assert from "node:assert/strict";
import { analyzeHwpx, fillHwpx, amountToWon, formatAmount, amountUnitOf } from "../../modules/rfp/hwpx.js";
import { applyTeamPlan, ruleTeamPlan } from "../../modules/rfp/team-plan.js";
import { archive } from "./fixtures.js";

const NOW = new Date("2026-12-03T00:00:00Z");
const esc = s => String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;");
/** 주소가 있는 표. 칸: [글, 열, 행, 열병합, 행병합]. */
function grid(rows, { id = "970", cols = 5, width = 6000 } = {}) {
  const tc = ([text, col, row, cs = 1, rs = 1]) => `<hp:tc borderFillIDRef="7"><hp:subList><hp:p id="7" paraPrIDRef="23" styleIDRef="8"><hp:run charPrIDRef="17">${text ? `<hp:t>${esc(text)}</hp:t>` : ""}</hp:run></hp:p></hp:subList><hp:cellAddr colAddr="${col}" rowAddr="${row}"/><hp:cellSpan colSpan="${cs}" rowSpan="${rs}"/><hp:cellSz width="${Math.round(width / cols) * cs}" height="1000"/></hp:tc>`;
  return `<hp:tbl id="${id}" rowCnt="${rows.length}" colCnt="${cols}" borderFillIDRef="7"><hp:sz width="${width}" height="${rows.length * 1000}"/>${rows.map(r => `<hp:tr>${r.map(tc).join("")}</hp:tr>`).join("")}</hp:tbl>`;
}
const texts = bytes => analyzeHwpx(bytes).tables.map(t => t.rows.map(r => r.map(c => c.text)));
const staffOf = n => Array.from({ length: n }, (_, i) => ({ id: `s${i}`, name: `합성인력${i}`, position: ["대표이사", "실장", "선임", "주임", "대리", "사원", "매니저", "인턴"][i % 8], department: ["경영", "기획실", "디자인팀", "콘텐츠팀", "홍보팀"][i % 5], workType: "상근", hiredOn: `20${15 + (i % 9)}-03-02` }));
const run = (bytes, people, plan = ruleTeamPlan(people, [])) => ({ plan, out: fillHwpx(bytes, { staff: applyTeamPlan(people, plan, { now: NOW }), team: plan }) });

test("1·2·3·4: 주요사업실적 — 구분은 공공기관, 금액은 천 단위 쉼표, 비고는 빈칸, 발주처는 issuer", () => {
  const bytes = archive([grid([
    [["연번", 0, 0], ["구분(민간/공공기관)", 1, 0], ["사업명", 2, 0], ["발주처", 3, 0], ["계약금액(원)", 4, 0], ["비고", 5, 0]],
    [["", 0, 1], ["", 1, 1], ["", 2, 1], ["", 3, 1], ["", 4, 1], ["", 5, 1]],
    [["", 0, 2], ["", 1, 2], ["", 2, 2], ["", 3, 2], ["", 4, 2], ["", 5, 2]],
  ], { cols: 6 })]);
  const performance = [
    { id: "p1", taskName: "합성 행사 A", client: "", issuer: "합성진흥원", amount: "125000000", note: "메모" },
    { id: "p2", taskName: "합성 행사 B", client: undefined, issuer: "합성재단", amount: 8000000, summary: "요약" },
  ];
  const { bytes: out } = fillHwpx(bytes, { performance });
  const rows = texts(out)[0];
  assert.deepEqual(rows[1], ["1", "공공기관", "합성 행사 A", "합성진흥원", "125,000,000", ""]);
  assert.deepEqual(rows[2], ["2", "공공기관", "합성 행사 B", "합성재단", "8,000,000", ""]);
});

test("2: 서식 머리글이 천원·백만원이면 그 단위로 맞춘다", () => {
  assert.equal(amountUnitOf("계약금액(단위: 천원)"), "천원");
  assert.equal(amountUnitOf("금액 (백만원)"), "백만원");
  assert.equal(amountUnitOf("계약금액"), "원");
  assert.equal(formatAmount("125,000,000원", "천원"), "125,000");
  assert.equal(formatAmount(125000000, "백만원"), "125");
  assert.equal(formatAmount("1.2억", "원"), null);
  assert.equal(amountToWon("125,000,000 (50%)"), 125000000);
  const bytes = archive([grid([
    [["사업명", 0, 0], ["계약금액(천원)", 1, 0]],
    [["", 0, 1], ["", 1, 1]],
  ], { cols: 2 })]);
  const { bytes: out } = fillHwpx(bytes, { performance: [{ id: "p1", taskName: "합성", amount: "125000000" }] });
  assert.deepEqual(texts(out)[0][1], ["합성", "125,000"]);
});

test("1: 구분 열에 민간·공공 선택지가 없으면 채우지 않는다", () => {
  const bytes = archive([grid([
    [["사업명", 0, 0], ["구분", 1, 0]],
    [["", 0, 1], ["", 1, 1]],
  ], { cols: 2 })]);
  const { bytes: out } = fillHwpx(bytes, { performance: [{ id: "p1", taskName: "합성" }] });
  assert.deepEqual(texts(out)[0][1], ["합성", ""]);
});

test("7: 투입인력 총괄표 — 세로로 합친 칸이 있어도 지정한 인원이 모두 들어간다", () => {
  const people = staffOf(5);
  const bytes = archive([grid([
    [["구분", 0, 0], ["성명", 1, 0], ["직위", 2, 0], ["담당업무", 3, 0], ["주요업무 수행능력", 4, 0]],
    [["참여", 0, 1, 1, 2], ["", 1, 1], ["", 2, 1], ["", 3, 1], ["", 4, 1]],
    [["", 1, 2], ["", 2, 2], ["", 3, 2], ["", 4, 2]],
  ])]);
  const { out } = run(bytes, people);
  const t = texts(out.bytes)[0];
  for (const p of people) assert.ok(t.flat().includes(p.name), `${p.name} 누락: ${JSON.stringify(t)}`);
  assert.equal(out.report.staff, 5);
  assert.equal(out.report.verification.missingStaffIds.length, 0);
});

test("7: 빈 행이 하나뿐이어도 행을 늘려 모든 인원을 넣는다", () => {
  const people = staffOf(4);
  const bytes = archive([grid([
    [["성명", 0, 0], ["직위", 1, 0], ["담당업무", 2, 0], ["주요업무 수행능력", 3, 0]],
    [["", 0, 1], ["", 1, 1], ["", 2, 1], ["", 3, 1]],
    [["합계", 0, 2, 4]],
  ], { cols: 4 })]);
  const { out } = run(bytes, people);
  const t = texts(out.bytes)[0];
  for (const p of people) assert.ok(t.flat().includes(p.name), p.name);
  assert.equal(t.at(-1)[0], "합계", "합계 줄은 맨 아래에 남는다");
});

test("5: 조직도 — 부문·인원이 칸보다 많으면 부문 상자와 인원 칸을 옆·아래로 늘린다", () => {
  const people = staffOf(8);
  const bytes = archive([grid([
    [["사업총괄책임자", 1, 0, 2]],
    [["성명, 직위", 1, 1, 2]],
    [["(디자인) 분야 책임자", 0, 2, 2], ["(운영) 분야 책임자", 2, 2, 2]],
    [["성명, 직위", 0, 3, 2], ["성명, 직위", 2, 3, 2]],
  ], { cols: 4, width: 8000 })]);
  const plan = {
    source: "rule", ceoId: "s0", leadId: "s1", members: {},
    divisions: [
      { name: "디자인", leadId: "s2", memberIds: ["s2", "s3", "s4"] },
      { name: "운영", leadId: "s5", memberIds: ["s5"] },
      { name: "홍보", leadId: "s6", memberIds: ["s6", "s7"] },
    ],
  };
  const { out } = run(bytes, people, plan);
  const t = texts(out.bytes)[0];
  const all = t.flat().join("|");
  for (const p of people.slice(1)) assert.ok(all.includes(p.name), `${p.name} 누락: ${all}`);
  assert.ok(t[2].length >= 3, `부문 상자가 늘어야 한다: ${t[2].join("|")}`);
  assert.ok(t[2].some(x => /홍보/.test(x)), t[2].join("|"));
  assert.ok(out.report.warnings.some(w => /조직도 칸이 모자라/.test(w)));
  // 표 너비는 그대로이고 칸 수만 늘었다.
  assert.ok(!/외 \d+명/.test(all), "자리가 있으니 '외 N명'으로 줄이지 않는다");
});

// ───── 9: 평가기준 분석 ─────
import { buildCandidates, explain, looksPublic, parseEvaluation, scoreSelection, selectBest } from "../../modules/rfp/evaluation.js";
const RFP = [
  "합성 청년 창업 박람회 운영 용역 제안요청서", "제안서 평가 기준", "수행실적 평가",
  "유사사업 수행실적 건수", "최근 3년 이내 5건 이상 10점", "3건 이상 8점", "1건 이상 5점",
  "유사사업 수행실적 금액", "10억원 이상 10점", "5억원 이상 7점",
  "발주처 유형", "공공기관 5점", "민간 3점",
  "사업 이해도 10점", "합계 100점",
].join("\n");
const pool = [
  { id: "a", taskName: "합성 청년 창업 박람회 운영", client: "", issuer: "합성창업진흥원", amount: "1200000000", year: "2026", field: "행사 기획·운영" },
  { id: "b", taskName: "합성 창업 박람회 대행", client: "합성재단", amount: "600,000,000", year: "2025", field: "행사 기획·운영" },
  { id: "c", taskName: "합성 청년 창업 포럼 운영", issuer: "합성공단", amount: "50,000,000", year: "2024", field: "행사 기획·운영" },
  { id: "d", taskName: "합성 창업 박람회 용역", issuer: "합성 주식회사", amount: "80,000,000", year: "2023", field: "행사 기획·운영" },
  { id: "e", taskName: "합성 사무용품 납품", issuer: "합성 주식회사", amount: "3,000,000", year: "2025", field: "" },
];

test("9: 제안요청서의 수행실적 평가요소(배점·구간)를 읽는다", () => {
  const parsed = parseEvaluation(RFP);
  assert.equal(parsed.found, true);
  const by = kind => parsed.criteria.filter(c => c.kind === kind);
  const count = by("count")[0], amount = by("amount")[0], type = by("clientType")[0];
  assert.equal(count.max, 10);
  assert.deepEqual(count.tiers.map(t => [t.min, t.score]), [[1, 5], [3, 8], [5, 10]]);
  assert.equal(count.windowYears, 3);
  assert.deepEqual(amount.tiers.map(t => [t.min, t.score]), [[5e8, 7], [1e9, 10]]);
  assert.deepEqual(type.scores, { public: 5, private: 3 });
  assert.equal(parsed.totalPoints, 100);
  assert.ok(parsed.other.some(o => o.label === "사업 이해도" && o.max === 10));
  assert.equal(parseEvaluation("평가 기준이 없는 본문").found, false);
});

test("9: 점수가 가장 높아지도록 실적을 고르고 이유·예상 점수를 설명한다", () => {
  const { criteria } = parseEvaluation(RFP);
  const { candidates } = buildCandidates(pool, "합성 청년 창업 박람회 운영 용역", { now: NOW });
  assert.equal(looksPublic("합성창업진흥원"), true);
  assert.equal(looksPublic("합성 주식회사"), false);
  const ids = selectBest(criteria, candidates, { now: NOW });
  assert.ok(ids.includes("a"), "10억 이상·공공기관 실적을 반드시 포함");
  assert.ok(!ids.includes("e"), "비슷하지 않은 실적은 고르지 않는다");
  const best = scoreSelection(criteria, candidates, ids, { now: NOW });
  const none = scoreSelection(criteria, candidates, [], { now: NOW });
  assert.equal(none.total, 0);
  assert.equal(best.max, 25);
  assert.ok(best.total > 20, `예상 ${best.total}/${best.max}`);
  // 체크를 빼면 점수가 내려가고 설명에 반영된다.
  const less = scoreSelection(criteria, candidates, ids.filter(id => id !== "a"), { now: NOW });
  assert.ok(less.total < best.total);
  const text = explain(criteria, best, { totalPoints: 100 }).join("\n");
  assert.match(text, /점 만점 중/);
  assert.match(text, /유사사업 수행실적 건수/);
});

test("9: 평가요소를 못 찾으면 유사도 순으로만 고른다", () => {
  const { candidates } = buildCandidates(pool, "합성 청년 창업 박람회 운영 용역", { now: NOW });
  const ids = selectBest([], candidates, { now: NOW });
  assert.ok(ids.length >= 1 && ids.length <= 5 && !ids.includes("e"));
  assert.match(explain([], null)[0], /찾지 못했습니다/);
});

// ───── 6: 주요업무 수행능력 ─────
import { capabilityFor } from "../../modules/rfp/team-plan.js";
import { aiTeamPlan, cleanCapability } from "../../modules/rfp/ai-plan.js";
import { recommendForRfp } from "../../modules/rfp/recommend.js";
import { actions } from "../../modules/rfp/service.js";

test("6: 주요업무 수행능력은 사업 이름이 아니라 담당업무에 맞춘 역량 글이다 (규칙 기반)", () => {
  const people = staffOf(4);
  const performance = [{ id: "p", taskName: "합성 청년 창업 박람회 운영", year: "2025" }];
  const plan = ruleTeamPlan(people, performance, { topic: "합성 청년 창업 박람회 운영 제안요청서 행사 개막식" });
  const pm = plan.members[plan.leadId];
  assert.equal(pm.role, "총괄(PM)");
  assert.match(pm.capability, /사업 총괄·일정\/품질 관리, 행사 운영 총괄/);
  for (const m of Object.values(plan.members)) assert.ok(!m.capability.includes("박람회"), m.capability);
  assert.match(capabilityFor("디자인", ""), /디자인/);
  // 총괄표의 '주요업무 수행능력' 열에는 capability가, '주요 수행실적' 열에는 기존 실적이 들어간다.
  const bytes = archive([grid([
    [["성명", 0, 0], ["담당업무", 1, 0], ["주요업무 수행능력", 2, 0], ["주요 수행실적", 3, 0]],
    ...people.map((_, i) => [["", 0, i + 1], ["", 1, i + 1], ["", 2, i + 1], ["", 3, i + 1]]),
  ], { cols: 4 })]);
  const out = fillHwpx(bytes, { staff: applyTeamPlan(people, plan, { now: NOW }), team: plan });
  const rows = texts(out.bytes)[0].slice(1);
  assert.equal(rows.length, 4);
  for (const r of rows) { assert.ok(r[2] && !r[2].includes("박람회"), r.join("|")); }
  assert.ok(rows.some(r => r[3].includes("박람회")), "실적 열은 그대로 실적");
});

test("6: Claude에는 S/P 번호만 보내고, 수행능력에 실적 제목이 그대로 들어오면 규칙 문구로 대신한다", async () => {
  const people = staffOf(3), perfs = [{ id: "p1", taskName: "합성 청년 창업 박람회 운영", year: "2026" }];
  const base = ruleTeamPlan(people, perfs, { topic: "행사" });
  let request;
  const client = { beta: { messages: { create: async body => { request = body; return { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({
    pm: "S2", notes: [], divisions: [],
    people: [
      { ref: "S2", role: "총괄(PM)", assignment: "전담", main_work: [], capability: "사업 총괄·일정/품질 관리, 행사 운영 총괄, 콘텐츠 기획" },
      { ref: "S3", role: "홍보", assignment: "전담", main_work: [], capability: "합성 청년 창업 박람회 운영 수행" },
    ],
  }) }] }; } } } };
  const plan = await aiTeamPlan({ rfpText: "본문", staff: people, performance: perfs, base, topic: "행사" }, { client, now: NOW });
  const sent = JSON.stringify(request);
  for (const p of people) assert.ok(!sent.includes(p.name), "이름은 보내지 않는다");
  assert.match(sent, /capability/);
  assert.equal(plan.members.s1.capability, "사업 총괄·일정/품질 관리, 행사 운영 총괄, 콘텐츠 기획");
  assert.ok(!plan.members.s2.capability.includes("박람회"), plan.members.s2.capability);
  assert.equal(cleanCapability("합성 청년 창업 박람회 운영 수행", perfs), null);
  assert.equal(cleanCapability("", perfs), null);
});

// ───── 8: 추천 이유 ─────
test("8: 추천 자료마다 왜 골랐는지 이유가 붙는다", () => {
  const rec = recommendForRfp({
    name: "합성 청년 창업 박람회 운영 제안요청서.hwpx", body: "경력 5년 이상 인력", performances: pool,
    staff: [{ id: "s1", name: "합성가", career: "8년", careerVerified: true }, { id: "s2", name: "합성나", career: "", careerVerified: false }], now: NOW,
  });
  assert.ok(rec.matches.length >= 1);
  for (const m of rec.matches) assert.ok(m.reasons.length >= 1 && m.reasons.every(r => typeof r === "string" && r), JSON.stringify(m));
  assert.ok(rec.matches[0].reasons.some(r => /사업명과 겹치는 표현|제목 유사도/.test(r)));
  assert.match(rec.people[0].reasons[0], /요구 5년 이상 충족/);
  assert.match(rec.people.at(-1).reasons[0], /확인/);
  // 발주처는 client가 비어도 issuer로 같은 발주처를 알아본다.
  const same = recommendForRfp({ name: "합성 창업 박람회", body: "", performances: pool, staff: [], bidTitle: "", now: NOW });
  assert.ok(same.matches.length);
});

// ───── 서비스 액션 ─────
test("evaluate·team-plan 액션: 평가요소로 채점하고, 채우기 전에 작성안만 만든다", async () => {
  const { criteria } = parseEvaluation(RFP);
  const out = await actions.evaluate({ name: "합성 청년 창업 박람회 운영 제안요청서.hwpx", body: RFP, criteria }, { pool });
  assert.ok(out.selectedIds.includes("a"));
  assert.ok(out.result.total > 0 && out.result.max === 25);
  assert.ok(out.candidates.every(c => c.id && c.taskName));
  assert.ok(out.explanation.length > 2);
  await assert.rejects(actions.evaluate({ criteria: "x" }, { pool }), /평가요소/);
  const bytes = archive([grid([[["성명", 0, 0], ["직위", 1, 0]], [["", 0, 1], ["", 1, 1]]], { cols: 2 })]);
  const form = new FormData();
  form.set("file", new File([bytes], "합성 제안요청서.hwpx")); form.set("ai", "0");
  const planned = await actions["team-plan"](form, { staff: staffOf(3), performance: [], pool: [] });
  assert.equal(planned.plan.source, "rule");
  assert.ok(planned.plan.members.s1.capability);
  await assert.rejects(actions["team-plan"](form, { staff: [], performance: [], pool: [] }), /인력/);
});

test("리뷰 반영: 소수점·여러 숫자 금액은 부풀리지 않는다", () => {
  assert.equal(formatAmount("50000000.00"), "50,000,000");
  assert.equal(formatAmount("2025.12.1 계약 30,000,000"), null);
});
