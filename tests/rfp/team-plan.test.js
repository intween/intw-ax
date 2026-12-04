import test from "node:test";
import assert from "node:assert/strict";
import { analyzeHwpx, fillHwpx, orgUnitSlots, isPlaceholderText } from "../../modules/rfp/hwpx.js";
import { applyTeamPlan, ruleTeamPlan, sanitizeTeamPlan, tenureText } from "../../modules/rfp/team-plan.js";
import { aiTeamPlan } from "../../modules/rfp/ai-plan.js";
import { archive, table } from "./fixtures.js";

const NOW = new Date("2026-12-03T00:00:00Z");
const staff = [
  { id: "s1", name: "합성가", position: "대표이사", department: "경영", workType: "상근", hiredOn: "2016-03-02", educationSchool: "합성대", educationMajor: "경영", educationDegree: "석사" },
  { id: "s2", name: "합성나", position: "실장", department: "기획실", workType: "상근", hiredOn: "2019-05-01" },
  { id: "s3", name: "합성다", position: "선임", department: "디자인팀", workType: "상근", hiredOn: "2022-01-03" },
  { id: "s4", name: "합성라", position: "사원", department: "기획실", workType: "비상근", hiredOn: "2025-02-01" },
];
const perf = [{ id: "p1", taskName: "합성 축제 운영", year: "2025" }, { id: "p2", taskName: "합성 포럼", year: "2017" }];

// 셀 주소가 있는 조직도 표(한컴 HWPX와 같은 구조).
function orgTable() {
  const tc = (text, col, row, colSpan = 1) => `<hp:tc borderFillIDRef="7"><hp:subList><hp:p id="7" paraPrIDRef="23" styleIDRef="8"><hp:run charPrIDRef="17">${text ? `<hp:t>${text}</hp:t>` : ""}</hp:run></hp:p></hp:subList><hp:cellAddr colAddr="${col}" rowAddr="${row}"/><hp:cellSpan colSpan="${colSpan}" rowSpan="1"/><hp:cellSz width="1000" height="1000"/></hp:tc>`;
  return `<hp:tbl id="950" rowCnt="4" colCnt="3" borderFillIDRef="7"><hp:tr>${tc("", 0, 0)}${tc("사 업 책 임 자", 1, 0)}${tc("", 2, 0)}</hp:tr><hp:tr>${tc("", 0, 1)}${tc("직위, 성명", 1, 1)}${tc("", 2, 1)}</hp:tr><hp:tr>${tc("부문", 0, 2)}${tc("", 1, 2)}${tc("부문", 2, 2)}</hp:tr><hp:tr>${tc("직위, 성명", 0, 3)}${tc("", 1, 3)}${tc("직위, 성명", 2, 3)}</hp:tr></hp:tbl>`;
}
const rows = t => t.rows.map(r => r.map(c => c.text));

test("tenure and placeholders", () => {
  assert.equal(tenureText("2019-05-01", NOW), "7년 7개월");
  assert.equal(tenureText("2026-12-01", NOW), "0개월");
  assert.equal(tenureText(null, NOW), "");
  for (const v of ["직위, 성명", "( 직위 성명 )", "○○○", "성명/직위"]) assert.ok(isPlaceholderText(v), v);
  for (const v of ["성명", "직위", "사업책임자"]) assert.ok(!isPlaceholderText(v), v);
});

test("rule plan: a full-time PM, and one department spread over the org boxes", () => {
  const same = [staff[0], { ...staff[1], workType: "비상근" }, { ...staff[2], department: "기획실" }, { ...staff[3], workType: "상근" }, { id: "s5", name: "합성마", position: "주임", department: "기획실", workType: "상근" }];
  const plan = ruleTeamPlan(same, [], { unitSlots: 3 });
  assert.equal(plan.leadId, "s3", "비상근 실장보다 상근 선임");
  assert.equal(plan.divisions.length, 3);
  assert.equal(new Set(plan.divisions.map(d => d.name)).size, 3);
  assert.ok(plan.divisions.every(d => plan.members[d.leadId].role !== "총괄(PM)"));
});

test("rule plan: PM is the senior non-CEO, divisions split to match org boxes", () => {
  const plan = ruleTeamPlan(staff, perf, { unitSlots: 2 });
  assert.equal(plan.ceoId, "s1");
  assert.equal(plan.leadId, "s2");
  assert.deepEqual(plan.divisions.map(d => d.leadId).sort(), ["s3", "s4"]);
  assert.equal(plan.members.s4.assignment, "참여");
  assert.equal(plan.members.s2.role, "총괄(PM)");
  assert.equal(plan.members.s3.mainWork, "합성 축제 운영", "입사 후 실적만");
  assert.deepEqual(applyTeamPlan(staff, plan, { now: NOW }).map(p => p.id), ["s2", "s1", "s3", "s4"]);
});

test("form 13 style table: all eight headers map and every person gets a row, PM first", () => {
  const bytes = archive([table([["구분", "업체명", "성 명", "직위", "담당업무", "주요용역 수행실적", "근무경력", "최종학력(전공학위)"], ...Array(5).fill(Array(8).fill(null))])]);
  const t = analyzeHwpx(bytes).tables[0];
  assert.equal(t.kind, "staff"); assert.equal(t.mode, "repeat"); assert.equal(t.availableRows, 5);
  assert.deepEqual(Object.values(t.columns), ["assignment", "company", "name", "position", "role", "mainWork", "careerYears", "educationMajorDegree"]);
  const plan = ruleTeamPlan(staff, perf);
  const out = fillHwpx(bytes, { staff: applyTeamPlan(staff, plan, { now: NOW }), performance: perf, team: plan });
  const got = rows(analyzeHwpx(out.bytes).tables[0]);
  assert.deepEqual(got[1], ["전담", "(주)인트윈", "합성나", "실장", "총괄(PM)", "합성 축제 운영", "7년 7개월", "확인 필요"]);
  assert.deepEqual(got[2].slice(2), ["합성가", "대표이사", "사업 자문", "합성 축제 운영 외 1건", "10년 9개월", "경영(석사)"]);
  assert.equal(got[4][0], "참여");
  assert.deepEqual(got[5], Array(8).fill(""));
  assert.deepEqual(out.report.verification.missingStaffIds, []);
});

test("rows labelled 대표자 / 책임자(PM) get those people; other labelled rows fill in order", () => {
  const bytes = archive([table([["소속기관", "성명", "직위", "비고"], [null, null, null, "대표자"], [null, null, null, "책임자(PM)"], [null, null, null, "참여인력"], [null, null, null, "참여인력"]])]);
  const plan = ruleTeamPlan(staff, perf);
  const out = fillHwpx(bytes, { staff: applyTeamPlan(staff, plan, { now: NOW }), team: plan });
  assert.deepEqual(rows(analyzeHwpx(out.bytes).tables[0]).slice(1).map(r => r[1] + "/" + r[3]), ["합성가/대표자", "합성나/책임자(PM)", "합성다/참여인력", "합성라/참여인력"]);
});

test("org chart placeholders: PM under 사업책임자, generic 부문 labels renamed, leftovers warned", () => {
  const bytes = archive([orgTable()]);
  assert.equal(orgUnitSlots(bytes), 2);
  assert.equal(analyzeHwpx(bytes).tables[0].placeholders, 3);
  const plan = ruleTeamPlan(staff, perf, { unitSlots: 2 });
  const out = fillHwpx(bytes, { staff: applyTeamPlan(staff, plan, { now: NOW }), team: plan });
  const got = rows(analyzeHwpx(out.bytes).tables[0]);
  assert.equal(got[1][1], "실장 합성나");
  assert.deepEqual([got[2][0], got[2][2]].sort(), ["디자인 부문", "운영 부문"]);
  assert.deepEqual([got[3][0], got[3][2]].sort(), ["사원 합성라", "선임 합성다"]);
  assert.ok(!got.flat().some(isPlaceholderText));
  const one = { ...plan, divisions: plan.divisions.slice(0, 1) };
  const partial = fillHwpx(bytes, { staff: applyTeamPlan(staff, one, { now: NOW }), team: one });
  assert.ok(partial.report.warnings.some(w => /조직도 칸 1개는 맡을 인원이 없어 비워/.test(w)));
  assert.ok(!rows(analyzeHwpx(partial.bytes).tables[0]).flat().some(isPlaceholderText), '남은 자리표시는 지운다');
  assert.throws(() => fillHwpx(bytes, { staff: applyTeamPlan(staff, plan, { now: NOW }) }), /빈 칸/, "작성안이 없으면 조직도는 건드리지 않는다");
});

test("a returned plan is accepted only for the selected people", () => {
  const clean = sanitizeTeamPlan({ source: "ai", leadId: "x9", ceoId: "s1", members: { s2: { role: "A".repeat(80), assignment: "겸임" }, zz: { role: "x" } }, divisions: [{ name: "운영 부문", leadId: "s3", memberIds: ["s3", "nope"] }, { name: "가짜", leadId: "nope" }] }, staff);
  assert.equal(clean.leadId, null);
  assert.equal(clean.members.s2.role.length, 40);
  assert.equal(clean.members.s2.assignment, "");
  assert.equal(clean.members.zz, undefined);
  assert.deepEqual(clean.divisions, [{ name: "운영 부문", leadId: "s3", memberIds: ["s3"] }]);
  assert.equal(sanitizeTeamPlan(null, staff), null);
});

test("Claude plan: sends no names, maps S/P refs back, rejects refusals", async () => {
  let request;
  const reply = out => ({ beta: { messages: { create: async body => { request = body; return { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(out) }] }; } } } });
  const base = ruleTeamPlan(staff, perf);
  const plan = await aiTeamPlan({ rfpText: "합성 제안요청서 본문", staff, performance: perf, base, unitSlots: 2 }, { client: reply({
    pm: "S1", notes: ["확인"], divisions: [{ name: "행사 운영 부문", lead: "S2", members: ["S2", "S4"] }, { name: "홍보", lead: "S3", members: ["S3", "S99"] }],
    people: [{ ref: "S2", role: "프로그램 운영", assignment: "전담", main_work: ["P1", "P7"], capability: "프로그램 기획·운영, 참가자 관리, 현장 진행 총괄" }, { ref: "S9", role: "x", assignment: "참여", main_work: [] }],
  }), now: NOW });
  const sent = JSON.stringify(request);
  for (const p of staff) assert.ok(!sent.includes(p.name), "이름은 보내지 않는다");
  assert.equal(request.model, "claude-opus-5-5");
  assert.equal(request.output_config.format.type, "json_schema");
  assert.match(sent, /부문 칸이 2개/);
  assert.equal(plan.source, "ai");
  assert.equal(plan.leadId, "s1");
  assert.deepEqual(plan.divisions.map(d => [d.name, d.leadId, d.memberIds]), [["행사 운영 부문", "s2", ["s2", "s4"]], ["홍보 부문", "s3", ["s3"]]]);
  assert.deepEqual(plan.members.s2, { role: "프로그램 운영", assignment: "전담", mainWork: "합성 축제 운영", capability: "프로그램 기획·운영, 참가자 관리, 현장 진행 총괄" });
  assert.equal(plan.members.s3.role, base.members.s3.role, "AI가 빠뜨린 사람은 규칙 값 유지");
  const refuse = { beta: { messages: { create: async () => ({ stop_reason: "refusal", content: [] }) } } };
  await assert.rejects(aiTeamPlan({ rfpText: "x", staff, performance: perf, base }, { client: refuse }), /처리하지/);
  await assert.rejects(aiTeamPlan({ rfpText: "x", staff, performance: perf, base }, { env: {} }), /꺼져/);
});

test("fill action: plan picks similar company 실적 per person and returns the plan", async () => {
  const { actions } = await import("../../modules/rfp/service.js");
  const bytes = archive([table([["구분", "업체명", "성 명", "직위", "담당업무", "주요용역 수행실적", "근무경력", "최종학력(전공학위)"], ...Array(4).fill(Array(8).fill(null))])]);
  const form = new FormData();
  form.set("file", new File([bytes], "합성 축제 운영 제안요청서.hwpx"));
  form.set("staffIds", "[]"); form.set("performanceIds", "[]"); form.set("ai", "0");
  const pool = [{ id: "q1", taskName: "합성 도서 납품", year: "2025" }, { id: "q2", taskName: "합성 축제 운영 대행", year: "2024" }, { id: "q3", taskName: "합성 축제 운영 용역", year: "2018" }];
  const out = await actions.fill(form, { staff, performance: [], pool });
  assert.equal(out.plan.source, "rule");
  assert.match(out.plan.members.s3.mainWork, /^합성 축제 운영 대행/, "입사(2022) 후의 비슷한 실적");
  assert.match(out.plan.members.s1.mainWork, /합성 축제 운영/);
  assert.ok(out.dataBase64);
});
