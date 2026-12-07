// 실제 제안요청서에서 본 조직도·인력표 모양을 합성 데이터로 다시 만든 회귀 테스트(실명·실제 서식 없음).
import test from "node:test";
import assert from "node:assert/strict";
import { strToU8, unzipSync, strFromU8 } from "fflate";
import { analyzeHwpx, fillHwpx, isPlaceholderText, orgLayout } from "../../modules/rfp/hwpx.js";
import { applyTeamPlan, fitDivisions, ruleTeamPlan } from "../../modules/rfp/team-plan.js";
import { archive } from "./fixtures.js";

const NOW = new Date("2026-12-03T00:00:00Z");
const people = [
  { id: "a", name: "합성대표", position: "대표이사", department: "경영", workType: "상근", hiredOn: "2016-03-02" },
  { id: "b", name: "합성실장", position: "실장", department: "기획실", workType: "상근", hiredOn: "2019-05-01" },
  { id: "c", name: "합성선임", position: "선임", department: "디자인팀", workType: "상근", hiredOn: "2022-01-03" },
  { id: "d", name: "합성주임", position: "주임", department: "콘텐츠팀", workType: "상근", hiredOn: "2023-07-01" },
  { id: "e", name: "합성대리", position: "대리", department: "홍보팀", workType: "상근", hiredOn: "2021-02-01" },
  { id: "f", name: "합성사원", position: "사원", department: "기획실", workType: "상근", hiredOn: "2025-02-01" },
  { id: "g", name: "합성매니저", position: "매니저", department: "경영지원", workType: "상근", hiredOn: "2020-09-01" },
];
const esc = s => String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;");
/** 주소가 있는 표. 칸: [글(문자열 또는 문단 배열), 열, 행, 열병합, 행병합, 글자모양] */
function grid(rows, id = "960") {
  const tc = ([text, col, row, cs = 1, rs = 1, cp = 17]) => {
    const paras = (Array.isArray(text) ? text : [text]).map(t => `<hp:p id="7" paraPrIDRef="23" styleIDRef="8"><hp:run charPrIDRef="${cp}">${t ? `<hp:t>${esc(t)}</hp:t>` : ""}</hp:run></hp:p>`).join("");
    return `<hp:tc borderFillIDRef="7"><hp:subList>${paras}</hp:subList><hp:cellAddr colAddr="${col}" rowAddr="${row}"/><hp:cellSpan colSpan="${cs}" rowSpan="${rs}"/><hp:cellSz width="1000" height="1000"/></hp:tc>`;
  };
  return `<hp:tbl id="${id}" rowCnt="${rows.length}" colCnt="4" borderFillIDRef="7"><hp:sz width="4000" height="${rows.length * 1000}"/>${rows.map(r => `<hp:tr>${r.map(tc).join("")}</hp:tr>`).join("")}</hp:tbl>`;
}
const fill = (bytes, staff = people, layout = orgLayout(bytes)) => {
  const plan = ruleTeamPlan(staff, [], layout);
  return { plan, out: fillHwpx(bytes, { staff: applyTeamPlan(staff, plan, { now: NOW }), team: plan }) };
};
const texts = bytes => analyzeHwpx(bytes).tables.map(t => t.rows.map(r => r.map(c => c.text)));

test("divisions are merged down to the number of org boxes", () => {
  const plan = ruleTeamPlan(people, [], { unitSlots: 3 });
  assert.equal(plan.divisions.length, 3);
  const ids = plan.divisions.flatMap(d => d.memberIds).sort();
  assert.deepEqual(ids, ["c", "d", "e", "f", "g"], "합쳐도 빠지는 사람이 없다");
  const merged = fitDivisions([{ name: "디자인 부문", leadId: "c", memberIds: ["c"] }, { name: "홍보 부문", leadId: "e", memberIds: ["e"] }], 1, id => people.find(p => p.id === id).position);
  assert.deepEqual(merged, [{ name: "디자인·홍보 부문", leadId: "e", memberIds: ["e", "c"] }]);
});

test("spaced '책 임 자 :' / '참여인력 : -' lines under 분야 boxes, PM box blank", () => {
  const bytes = archive([grid([
    [["용역 총괄책임자(PM)", 1, 0, 2]],
    [["", 1, 1, 2]],
    [["○○○분야", 0, 2], ["○○○분야", 1, 2], ["○○○분야", 2, 2]],
    [[["책 임 자 : ", "참여인력 : "], 0, 3], [["책 임 자 : ", "참여인력 : "], 1, 3], [["책 임 자 : ", "참여인력 : -"], 2, 3]],
  ])]);
  assert.equal(orgLayout(bytes).unitSlots, 3);
  const { out } = fill(bytes);
  const t = texts(out.bytes)[0];
  assert.equal(t[1][0], "실장 합성실장");
  assert.ok(t[2].every(x => / 분야$/.test(x) && !/○/.test(x)), t[2].join("|"));
  assert.ok(t[3].every(x => /책 임 자: 합성\S+ \S+/.test(x)), t[3].join("|"));
  assert.ok(t[3].some(x => /참여인력: 합성\S+ \S+/.test(x)), "구성원이 있는 부문은 참여인력도 적는다");
});

test("member placeholders under a named 분야 box: lead, then members, then 'N명' total", () => {
  const bytes = archive([grid([
    [["사업총괄책임자", 1, 0]],
    [["성명, 직위", 1, 1]],
    [["(디자인) 분야 책임자", 0, 2, 2], ["(운영) 분야 책임자", 2, 2, 2]],
    [["성명, 직위", 0, 3, 2], ["성명, 직위", 2, 3, 2]],
    [["총 계", 0, 4], ["○○명", 1, 4], ["총 계", 2, 4], ["○○명", 3, 4]],
    [["성명, 직위", 0, 5, 2], ["성명, 직위", 2, 5, 2]],
    [["성명, 직위", 0, 6, 2], ["성명, 직위", 2, 6, 2]],
  ])]);
  const layout = orgLayout(bytes);
  assert.deepEqual(layout, { unitSlots: 2, unitNames: ["디자인", "운영"] });
  const { plan, out } = fill(bytes, people.slice(0, 6), layout);
  assert.deepEqual(plan.divisions.map(d => d.name), ["디자인", "운영"]);
  const t = texts(out.bytes)[0];
  assert.equal(t[1][0], "합성실장 실장");
  const big = plan.divisions.find(d => d.memberIds.length > 1), col = big.name === "디자인" ? 0 : 2;
  assert.ok(t[4].includes(`${big.memberIds.length}명`), t[4].join("|"));
  assert.ok(!t.flat().some(isPlaceholderText), "남은 자리는 지운다");
  assert.ok(out.report.warnings.some(w => /조직도 칸 \d+개는 맡을 인원이 없어/.test(w)));
});

test("'(부분별 실무자명)' takes every other member of the 부문", () => {
  const bytes = archive([grid([
    [["용역 총괄", 0, 0, 2]],
    [["(총 책임자명)", 0, 1, 2]],
    [["부   문", 0, 2], ["부    문", 1, 2]],
    [["(부분별 책임자명)", 0, 3], ["(부분별 책임자명)", 1, 3]],
    [[["(부분별 실무자명)", "", ""], 0, 4], [["(부분별 실무자명)", "", ""], 1, 4]],
  ])]);
  const { out } = fill(bytes);
  const t = texts(out.bytes)[0];
  assert.equal(t[1][0], "합성실장");
  assert.ok(t[2].every(x => / 부문$/.test(x) && x !== "부 문"), t[2].join("|"));
  assert.ok(t[4].some(x => /합성/.test(x)), "실무자 자리에 구성원");
  assert.ok(!t.flat().some(isPlaceholderText));
});

test("a bare '담당자명' label is a form label, not a placeholder, and survives", () => {
  assert.ok(!isPlaceholderText("담당자명"));
  assert.ok(isPlaceholderText("(담당자명)"));
  const bytes = archive([grid([[["홈페이지", 0, 0], ["", 1, 0, 3]], [["담당자명", 0, 1], ["", 1, 1], ["소    속", 2, 1], ["", 3, 1]]])]);
  assert.equal(analyzeHwpx(bytes).tables[0].placeholders, 0);
  assert.equal(orgLayout(bytes).unitSlots, 0, "라벨을 부문 칸으로 세지 않는다");
});

test("대표자 card gets the CEO; 부문 labels next to blanks never receive a division", () => {
  const bytes = archive([
    grid([[["대 표 자", 0, 0, 1, 2], ["성 명", 1, 0], ["", 2, 0]], [["직 위", 1, 1], ["", 2, 1]]], "961"),
    grid([[["사 업 책 임 자", 0, 0], ["성 명", 1, 0], ["", 2, 0]], [["소속부서", 0, 1], ["", 1, 1]]], "962"),
  ]);
  const { out } = fill(bytes);
  const [ceo, lead] = texts(out.bytes);
  assert.equal(ceo[0][2], "합성대표");
  assert.equal(ceo[1][1], "대표이사");
  assert.equal(lead[0][2], "합성실장");
});

test("an org chart table with a staff list underneath fills both, list rows by 부문", () => {
  const head = [["참여 분야별", 0, 4], ["성 명", 1, 4], ["직 위", 2, 4], ["관련업무 경력", 3, 4]];
  const blank = r => [0, 1, 2, 3].map(c => ["", c, r]);
  const bytes = archive([grid([
    [["용역 총괄책임자(PM)", 1, 0, 2]],
    [["", 1, 1, 2]],
    [["○○○분야", 0, 2, 2], ["○○○분야", 2, 2, 2]],
    [[["책임자 :", "담당자 :"], 0, 3, 2], [["책임자 :", "담당자 :"], 2, 3, 2]],
    head, blank(5), blank(6), blank(7),
  ])]);
  assert.equal(orgLayout(bytes).unitSlots, 2, "아래 인력 목록 머리글은 부문 칸이 아니다");
  const staff = people.slice(1, 6);
  const { out } = fill(bytes, staff);
  const t = texts(out.bytes)[0];
  assert.equal(t[1][0], "실장 합성실장");
  const names = t.slice(5).map(r => r[1]);
  assert.equal(names.length, 5, "사람이 행보다 많으면 행을 늘린다");
  assert.deepEqual([...names].sort(), staff.map(p => p.name).sort());
  assert.deepEqual(out.report.verification.missingStaffIds, []);
});

test("gray example text style is swapped for a black copy when a placeholder is filled", () => {
  const header = '<?xml version="1.0"?><hh:head xmlns:hh="http://www.hancom.co.kr/hwpml/2011/head"><hh:refList><hh:charProperties itemCnt="2"><hh:charPr id="17" height="1000" textColor="#000000"/><hh:charPr id="18" height="1000" textColor="#A6A6A6"/></hh:charProperties><hh:paraProperties><hh:paraPr id="23"/></hh:paraProperties><hh:styles><hh:style id="8" name="합성스타일"/></hh:styles></hh:refList></hh:head>';
  const bytes = archive([grid([[["사업총괄책임자", 0, 0]], [["성명, 직위", 0, 1, 1, 1, 18]]])], { "Contents/header.xml": strToU8(header) });
  const { out } = fill(bytes);
  const files = unzipSync(out.bytes), head = strFromU8(files["Contents/header.xml"]), sec = strFromU8(files["Contents/section0.xml"]);
  assert.match(head, /<hh:charPr id="19"[^>]*textColor="#000000"/);
  assert.match(head, /itemCnt="3"/);
  assert.match(sec, /charPrIDRef="19"><hp:t>합성실장 실장/);
});
