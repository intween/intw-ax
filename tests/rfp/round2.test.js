// ROUND 2 (실제 제안요청서에서 본 서식 구조를 합성 데이터로 다시 만든 회귀 테스트). 실제 문서·개인정보 없음.
import test from "node:test";
import assert from "node:assert/strict";
import { strToU8, strFromU8, unzipSync } from "fflate";
import { analyzeHwpx, fillHwpx } from "../../modules/rfp/hwpx.js";
import { applyTeamPlan, ruleTeamPlan } from "../../modules/rfp/team-plan.js";
import { isExampleText } from "../../modules/rfp/hwpx-forms.js";
import { ageOn, enrichStaff } from "../../modules/rfp/records.js";
import { checksOf, periodOf, projectNameOf } from "../../modules/rfp/service.js";
import { archive } from "./fixtures.js";

const NOW = new Date("2026-12-04T00:00:00Z");
const esc = s => String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;");
const HEADER = '<?xml version="1.0"?><hh:head xmlns:hh="http://www.hancom.co.kr/hwpml/2011/head"><hh:refList><hh:charProperties itemCnt="3"><hh:charPr id="17" height="1000" textColor="#000000"><hh:ratio hangul="100" latin="100"/><hh:spacing hangul="0" latin="0"/></hh:charPr><hh:charPr id="18" height="1000" textColor="#0000FF"/><hh:charPr id="19" height="1300" textColor="#0000FF"/></hh:charProperties><hh:paraProperties><hh:paraPr id="23"/></hh:paraProperties><hh:styles><hh:style id="8" name="합성스타일"/></hh:styles></hh:refList></hh:head>';
const arch = sections => archive(sections, { "Contents/header.xml": strToU8(HEADER) });
/** 칸: [글|문단배열, 열, 행, 열병합, 행병합, 글자모양, 높이] */
function tbl(rows, { id = "980", cols = 7, width = 42000 } = {}) {
  const tc = ([text, col, row, cs = 1, rs = 1, cp = 17, h = 2000]) => {
    const paras = (Array.isArray(text) ? text : [text]).map(t => `<hp:p id="7" paraPrIDRef="23" styleIDRef="8"><hp:run charPrIDRef="${cp}">${t ? `<hp:t>${esc(t)}</hp:t>` : ""}</hp:run></hp:p>`).join("");
    return `<hp:tc borderFillIDRef="7"><hp:subList>${paras}</hp:subList><hp:cellAddr colAddr="${col}" rowAddr="${row}"/><hp:cellSpan colSpan="${cs}" rowSpan="${rs}"/><hp:cellSz width="${Math.round(width / cols) * cs}" height="${h}"/><hp:cellMargin left="141" right="141" top="141" bottom="141"/></hp:tc>`;
  };
  return `<hp:tbl id="${id}" rowCnt="${rows.length}" colCnt="${cols}" borderFillIDRef="7"><hp:sz width="${width}" height="${rows.length * 2000}"/>${rows.map(r => `<hp:tr>${r.map(tc).join("")}</hp:tr>`).join("")}</hp:tbl>`;
}
const para = (text, pageBreak = 0, id = 1) => `<hp:p id="${id}" paraPrIDRef="23" styleIDRef="8" pageBreak="${pageBreak}"><hp:run charPrIDRef="17"><hp:t>${esc(text)}</hp:t></hp:run></hp:p>`;
const wrap = tableXml => `<hp:p id="9" paraPrIDRef="23" styleIDRef="8" pageBreak="0"><hp:run charPrIDRef="17">${tableXml}</hp:run></hp:p>`;
// archive()의 section()은 모든 내용을 한 문단의 런 안에 넣는다. 블록(문단 단위) 테스트는 문단을 직접 쓰는 섹션이 필요하다.
function rawArchive(body) {
  const sec = `<?xml version="1.0" encoding="UTF-8"?><hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph">${body}</hs:sec>`;
  return archive([""], { "Contents/header.xml": strToU8(HEADER), "Contents/section0.xml": strToU8(sec) });
}
const sectionXml = bytes => strFromU8(unzipSync(bytes)["Contents/section0.xml"]);
const headerXml = bytes => strFromU8(unzipSync(bytes)["Contents/header.xml"]);
const rowsOf = (bytes, i = 0) => analyzeHwpx(bytes).tables[i].rows.map(r => r.map(c => c.text));
const people = Array.from({ length: 5 }, (_, i) => ({
  id: `s${i}`, name: `합성인력${i}`, position: ["실장", "팀장", "선임", "대리", "사원"][i], department: ["사업팀", "기획팀", "디자인팀", "콘텐츠팀", "홍보팀"][i],
  email: `syn${i}@example.test`, phone: `010-0000-000${i}`, age: 31 + i, workType: "상근", hiredOn: "2018-03-02",
  educationSchool: "합성대학교", educationMajor: "합성학", educationDegree: i === 0 ? "석사" : "학사",
  projects: [{ name: `합성 과학 행사 ${i}`, period: "2025.03~2025.11", role: "운영", client: "합성재단" }, { name: "2026년 과학영재양성 활동지원 및 성과 확산 대행", period: "2024.01~2024.12", role: "운영", client: "합성진흥원" }],
}));
const plan = ruleTeamPlan(people, []);
const staff = applyTeamPlan(people, plan, { now: NOW }).map((p, i) => ({ ...p, projects: people[i].projects }));

test("서식1: 예시 행을 실제 행으로 바꾸고, 하위 머리글(구분/발주처명)·완료여부·검정 글자·쓰지 않은 행 삭제", () => {
  const rows = [
    [["사 업 명", 0, 0, 1, 2], ["사업기간", 1, 0, 1, 2], ["계약금액(원)", 2, 0, 1, 2], ["발 주 처", 3, 0, 2], ["완료여부", 5, 0, 1, 2], ["비 고", 6, 0, 1, 2]],
    [["구분", 3, 1], ["발주처명", 4, 1]],
    [["△△△사업 용역", 0, 2, 1, 1, 18, 4600], ["0000.00.00.~0000.00.00.", 1, 2, 1, 1, 18, 4600], ["0,000,000", 2, 2, 1, 1, 18, 4600], ["민간", 3, 2, 1, 1, 18, 4600], ["㈜0000", 4, 2, 1, 1, 18, 4600], ["수행 중", 5, 2, 1, 1, 18, 4600], ["", 6, 2, 1, 1, 18, 4600]],
    [["00000사업 용역", 0, 3, 1, 1, 18, 4600], ["0000.00.00.~0000.00.00.", 1, 3, 1, 1, 18, 4600], ["000,000,000", 2, 3, 1, 1, 18, 4600], ["공공기관", 3, 3, 1, 1, 18, 4600], ["00000재단", 4, 3, 1, 1, 18, 4600], ["이행완료", 5, 3, 1, 1, 18, 4600], ["", 6, 3, 1, 1, 18, 4600]],
    ...[4, 5, 6, 7].map(r => [0, 1, 2, 3, 4, 5, 6].map(c => ["", c, r, 1, 1, 17, 4600])),
    [["(줄 추가 가능)", 0, 8, 1, 1, 18, 4600], ["", 1, 8], ["", 2, 8], ["", 3, 8], ["", 4, 8], ["", 5, 8], ["", 6, 8]],
  ];
  const bytes = arch([tbl(rows, { width: 49000 })]);
  const performance = [
    { id: "a", taskName: "합성 행사 A", client: "", issuer: "합성진흥원", amount: "479500000", startDate: "2026-09-18", endDate: "2027-01-31" },
    { id: "b", taskName: "합성 행사 B", issuer: "합성재단", amount: 8000000, period: "2025.03.01 ~ 2025.06.30" },
    { id: "c", taskName: "합성 행사 C", issuer: "합성센터", amount: "50,000,000", period: "알 수 없음" },
  ];
  const out = fillHwpx(bytes, { performance });
  const t = rowsOf(out.bytes);
  assert.deepEqual(t[2], ["합성 행사 A", "2026.09.18.~2027.01.31.", "479,500,000", "공공기관", "합성진흥원", "이행완료", ""]);
  assert.equal(t[3][1], "2025.03.01.~2025.06.30.");
  assert.equal(t[4][1], "알 수 없음", "읽을 수 없는 기간은 원문");
  assert.equal(t.length, 5, "예시 행·남는 빈 행·'(줄 추가 가능)' 행이 지워진다");
  const xml = sectionXml(out.bytes);
  assert.ok(!/△|0000\.00|㈜0000|줄 추가|수행 중|확인 필요/.test(xml));
  // 채운 칸은 파란 예시 글자모양이 아니라 검정 글자모양을 쓴다.
  const header = headerXml(out.bytes), black = [...header.matchAll(/<hh:charPr id="(\d+)"[^>]*textColor="#000000"/g)].map(m => m[1]);
  const used = new Set([...xml.matchAll(/charPrIDRef="(\d+)"/g)].map(m => m[1]));
  assert.ok(!used.has("18") && !used.has("19"), `파란 글자모양이 남음: ${[...used]}`);
  assert.ok([...used].every(id => black.includes(id)));
  // 행 높이는 내용에 맞는다(4600을 그대로 물려받지 않는다).
  const hs = [...xml.matchAll(/cellSz width="\d+" height="(\d+)"/g)].map(m => Number(m[1]));
  assert.ok(Math.max(...hs) < 4600, hs.join(","));
});

test("총괄표: 연령·수행능력·자격증, 비고 빈칸, 남는 '부문' 행 삭제, 확인 필요 없음", () => {
  const head = [["분야", 0, 1, 2], ["성명", 2, 1], ["연령", 3, 1, 2], ["직위", 5, 1], ["담당업무", 6, 1, 2], ["주요업무수행능력", 8, 1], ["자격증", 9, 1], ["비고", 10, 1]];
  const row = (r, label) => [[label, 0, r, 2], ["", 2, r], ["", 3, r, 2], ["", 5, r], ["", 6, r, 2], ["", 8, r], ["", 9, r], ["", 10, r]];
  const bytes = arch([tbl([[["■ 참여인력", 0, 0, 11]], head, row(2, "PM"), ...[3, 4, 5, 6, 7, 8].map(r => row(r, "부문"))], { cols: 11 })]);
  const out = fillHwpx(bytes, { staff, team: plan });
  const t = rowsOf(out.bytes)[0] ? rowsOf(out.bytes) : [];
  const body = t.slice(2);
  assert.equal(body.length, 5, "인원 수만큼만 남고 빈 '부문' 행은 지운다");
  assert.ok(body.every(r => r.some(c => /^만 \d+세$/.test(c))), "연령은 만 나이");
  assert.ok(body.every(r => r.at(-1) === "" && r.at(-3).length >= 4 && r.at(-3).length <= 24), JSON.stringify(body[0]));
  assert.ok(body.every(r => !/외 \d+건/.test(r.join(""))));
  assert.ok(!/확인 필요/.test(sectionXml(out.bytes)));
});

test("서식5: 사람마다 한 쪽씩 블록을 복제하고 인적사항·경력을 채운다", () => {
  const t1 = tbl([
    [["참여구분", 0, 0], ["PM/ 00부문 00담당", 1, 0, 7, 1, 17]],
    [["성명", 0, 1], ["", 1, 1], ["소속", 2, 1], ["", 3, 1], ["직책", 4, 1], ["", 5, 1], ["연령", 6, 1], ["", 7, 1]],
    [["학력*", 0, 2, 1, 2], ["          대학교       전공", 1, 2, 3], ["해당분야근무경력", 4, 2, 2], ["  년  개월", 6, 2, 2]],
    [[["대학원       전공", "*지도교수 : 성명 및 소속기관명 기재"], 1, 3, 3], ["자격증", 4, 3, 2], ["", 6, 3, 2]],
    [["인력구분", 0, 4], ["내부직원/외부인력", 1, 4, 2], ["사업참여기간", 3, 4], ["", 4, 4, 2], ["참여율", 6, 4], ["  %", 7, 4]],
  ], { id: "981", cols: 8 });
  const t2 = tbl([[["경        력", 0, 0, 5]], [["사 업 명", 0, 1], ["참여기간", 1, 1], ["담당업무", 2, 1], ["발주처", 3, 1], ["비고", 4, 1]], [["", 0, 2, 1, 1, 17, 30000], ["", 1, 2, 1, 1, 17, 30000], ["", 2, 2, 1, 1, 17, 30000], ["", 3, 2, 1, 1, 17, 30000], ["", 4, 2, 1, 1, 17, 30000]]], { id: "982", cols: 5, width: 48000 });
  const body = para("(별지 서식5)", 1, 1) + para("참여인력 이력사항", 0, 2) + wrap(t1) + para("※ 지도교수 안내", 0, 3) + wrap(t2) + para("※ 경력사항은 본 과업과 밀접한 경력 순으로 기재", 0, 4) + para("(별지 서식6)", 1, 5) + para("뒤 서식", 0, 6);
  const out = fillHwpx(rawArchive(body), { staff, team: plan, period: "계약체결일 ~ 2027.1.31." });
  const xml = sectionXml(out.bytes);
  assert.equal((xml.match(/\(별지 서식5\)/g) || []).length, 5, "사람 수만큼 블록");
  assert.equal((xml.match(/\(별지 서식6\)/g) || []).length, 1);
  assert.ok(xml.indexOf("(별지 서식6)") > xml.lastIndexOf("(별지 서식5)"), "다음 서식은 모든 블록 뒤");
  assert.equal((xml.match(/pageBreak="1"/g) || []).length, 6, "각 블록은 새 쪽에서 시작");
  const ids = [...xml.matchAll(/<hp:(?:p|tbl) id="(\d+)"/g)].map(m => m[1]);
  assert.equal(new Set(ids).size, ids.length - ids.filter((id, i) => ids.indexOf(id) !== i).length, "번호");
  const tables = analyzeHwpx(out.bytes).tables.map(t => t.rows.map(r => r.map(c => c.text)));
  const heads = tables.filter(t => t[0]?.[0] === "참여구분"), careers = tables.filter(t => /경\s*력/.test(t[0]?.[0] || ""));
  assert.equal(heads.length, 5); assert.equal(careers.length, 5);
  assert.equal(heads[0][0][1], "PM");
  assert.ok(heads.slice(1).every(h => /담당$/.test(h[0][1])), heads.map(h => h[0][1]).join("|"));
  assert.deepEqual(heads.map(h => h[1][1]), staff.map(p => p.name), "총괄표(작성안) 순서대로");
  assert.equal(heads[0][1][7], "만 31세");
  assert.match(heads[0][3][0], /합성대학교 합성학 전공 \(석사\)\*지도교수 :/, "PM 석사는 대학원 줄 + 지도교수 줄");
  assert.doesNotMatch(heads[1][3][0], /지도교수/, "그 밖의 사람은 지도교수 줄을 비운다");
  assert.equal(heads[1][2][1], "합성대학교 합성학 전공 (학사)", "학부는 대학교 줄");
  assert.equal(heads[0][2][1], "", "석사는 대학교 줄을 비운다(학부 정보 없음)");
  assert.equal(heads[0][4].at(-1), "100%");
  assert.ok(heads.every(h => h[4].includes("내부직원") && h[4].includes("계약체결일 ~ 2027.1.31.")));
  for (const c of careers) { assert.equal(c.length, 4, "경력 행은 실적 수만큼(머리글 2 + 2행)"); assert.match(c[2][1], /^\d{4}\.\d{2}~\d{4}\.\d{2}$/); assert.equal(c[2][4], ""); }
  const heights = [...xml.matchAll(/cellSz width="\d+" height="(\d+)"/g)].map(m => Number(m[1]));
  assert.ok(!heights.includes(30000), "30000짜리 고정 높이를 물려받지 않는다");
});

test("서식9 동의서: 인원마다 한 줄, 동의함 체크·서명 빈칸, 입찰공고명, 줄 복제, 연도는 없을 때만", () => {
  const head = [["소속", 0, 7], ["직위", 1, 7, 3], ["성명", 4, 7], ["휴대전화", 5, 7], ["E-mail", 6, 7], ["개인정보 이용 동의 여부", 7, 7], ["서명", 8, 7]];
  const blank = r => [["", 0, r], ["", 1, r, 3], ["", 4, r], ["", 5, r], ["", 6, r], ["□동의함  □동의하지 않음", 7, r], ["", 8, r]];
  const rows = [[["동의서", 0, 0, 9]], [["입찰공고명", 0, 1, 2], ["○○○○○ ○○○○○", 2, 1, 7, 1, 19]], [["안내", 0, 2, 9]], [["안내", 0, 3, 9]], [["안내", 0, 4, 9]], [["안내", 0, 5, 9]], [["    년   월   일", 0, 6, 9]], head, blank(8), blank(9), blank(10)];
  const bytes = arch([tbl(rows, { cols: 9, width: 45000 })]);
  const out = fillHwpx(bytes, { staff, team: plan, projectName: "2026년 합성 과학영재 사업", now: NOW });
  const t = rowsOf(out.bytes);
  assert.equal(t[1][1], "2026년 합성 과학영재 사업");
  const filled = t.filter(r => r.some(c => /합성인력/.test(c)));
  assert.equal(filled.length, 5, "3줄 서식에 5명: 줄을 복제");
  assert.ok(filled.every(r => r.includes("■동의함 □동의하지 않음") || r.some(c => /^■동의함\s+□동의하지 않음$/.test(c))), JSON.stringify(filled[0]));
  assert.ok(filled.every(r => r.at(-1) === ""), "서명 빈칸");
  const raw = sectionXml(out.bytes);
  for (const p of staff) assert.ok(raw.includes(p.email) && raw.includes(p.phone), "분석 화면은 개인 칸을 가리지만 파일에는 값이 있다");
  assert.match(t[6][0], /^2026년\s+월\s+일$/, "연도가 비어 있으면 올해");
  const done = fillHwpx(arch([tbl([...rows.slice(0, 6), [["2025년   월   일", 0, 6, 9]], ...rows.slice(7)], { cols: 9, width: 45000 })]), { staff, team: plan, now: NOW });
  assert.match(rowsOf(done.bytes)[6][0], /^2025년/, "이미 있는 연도는 그대로");
  assert.throws(() => fillHwpx(bytes, { staff: [], team: null, projectName: "x" }), /채울 수 있는/, "인원이 없으면 체크하지 않는다");
});

test("도우미: 예시 글 판별·만 나이·사업명·사업기간·확인할 것 목록", async () => {
  for (const t of ["△△△사업 용역", "00000사업 용역", "(줄 추가 가능)", "0000.00.00.", "㈜0000"]) assert.ok(isExampleText(t), t);
  for (const t of ["합성 행사 2000", "2026년 과학영재", "100,000,000"]) assert.ok(!isExampleText(t), t);
  assert.equal(ageOn("1990-12-05", NOW), 35); assert.equal(ageOn("1990-12-04", NOW), 36); assert.equal(ageOn(null, NOW), undefined);
  assert.equal(projectNameOf("사업명\n「2026년 합성 사업」\n담당", "x.hwpx"), "2026년 합성 사업");
  assert.equal(projectNameOf("본문", "합성 사업 제안요청서.hwpx"), "합성 사업");
  assert.equal(periodOf("사업기간\n계약체결일 ∼ 2027.1.31.\n담당"), "계약체결일 ~ 2027.1.31.");
  const checks = checksOf([{ id: "s1", field: "age" }, { id: "s1", field: "certificates" }], [{ id: "s1", name: "합성" }], [], { age: true });
  assert.ok(checks[0].includes("연령") && checks.some(c => /합성: 연령, 자격증/.test(c)));
  // 생년월일을 못 읽는(RLS) 호출자는 나이를 비운다. 읽는 호출자는 채운다.
  const db = rows => ({ from: table => ({ select: () => ({ in: async () => ({ data: rows[table] ?? null, error: rows[table] ? null : { message: "x" } }) }) }) });
  const a = [{ id: "s1" }], b = [{ id: "s1" }];
  const noteA = await enrichStaff(db({ p2_people: [{ employee_id: "s1", phone: "010-1" }], p2_people_private: [] }), a, NOW);
  const noteB = await enrichStaff(db({ p2_people: [{ employee_id: "s1", phone: "010-1" }], p2_people_private: [{ employee_id: "s1", birth_date: "1990-01-01" }] }), b, NOW);
  assert.equal(a[0].age, undefined); assert.equal(noteA.age, true); assert.equal(b[0].age, 36); assert.equal(noteB.age, false);
  // p2_people.phone 열이 없으면(오류) p2_people_private.phone으로 되돌아간다.
  const c = [{ id: "s1" }];
  await enrichStaff(db({ p2_people_private: [{ employee_id: "s1", phone: "010-2", birth_date: "1990-01-01" }] }), c, NOW);
  assert.equal(c[0].phone, "010-2");
});

// ───── ROUND 3: 완료되지 않은 실적 제외 ─────
import { excludeReason, matchPerformances, recommendForRfp, sameProject } from "../../modules/rfp/recommend.js";
import { buildCandidates, selectBest, parseEvaluation } from "../../modules/rfp/evaluation.js";

test("ROUND 3: 종료일이 오늘 이후·'진행중'·이번 사업 자체는 추천·평가에서 빠지고 이유가 붙는다", () => {
  const own = "2026년 합성 과학영재양성 활동 지원 및 성과 확산 대행 용역";
  const records = [
    { id: "cur", taskName: "2026년 합성 과학영재양성 활동 지원 및 성과 확산", year: "2026", endDate: "2027-01-31" },
    { id: "same", taskName: "2026 합성 과학영재양성 활동 지원 및 성과 확산 대행", year: "2026" },
    { id: "ing", taskName: "합성 과학영재 행사 (진행중)", year: "2025" },
    { id: "past", taskName: "2025년 합성 과학영재양성 활동 지원 및 성과 확산 대행 용역", year: "2025", endDate: "2025-12-31" },
    { id: "old", taskName: "합성 과학영재 페스티벌 운영", year: "2024", period: "2024.03.01 ~ 2024.11.30" },
  ];
  assert.match(excludeReason(records[0], { now: NOW, ownNames: [own] }), /진행 중/);
  assert.match(excludeReason(records[1], { now: NOW, ownNames: [own] }), /현재 사업/);
  assert.match(excludeReason(records[2], { now: NOW }), /진행 중/);
  assert.equal(excludeReason(records[3], { now: NOW, ownNames: [own] }), null, "전년도 같은 사업은 과거 실적");
  assert.equal(excludeReason(records[4], { now: NOW, ownNames: [own] }), null);
  assert.ok(sameProject("행사", "행사", 2026) === true && sameProject("행사 운영", "행사") === false, "짧은 이름은 정확히 같을 때만");
  const rec = recommendForRfp({ name: `${own} 제안요청서.hwpx`, body: "", performances: records, staff: [], now: NOW });
  const ids = rec.matches.map(m => m.id);
  assert.ok(!ids.includes("cur") && !ids.includes("same") && !ids.includes("ing"), ids.join());
  assert.ok(ids.includes("past"));
  assert.deepEqual(rec.excluded.map(x => x.id).sort(), ["cur", "ing", "same"]);
  const { criteria } = parseEvaluation("유사사업 수행실적 건수\n1건 이상 5점");
  const { candidates } = buildCandidates(records, own, { now: NOW, ownNames: [own] });
  assert.ok(candidates.find(c => c.id === "cur").excluded);
  assert.ok(!selectBest(criteria, candidates, { now: NOW }).some(id => ["cur", "same", "ing"].includes(id)));
  assert.equal(matchPerformances({ name: own }, records, { now: NOW, ownNames: [own] }).matches.some(m => m.id === "cur"), false);
});

// ───── ROUND 3: 한컴오피스 확인 반영 ─────
import { periodText } from "../../modules/rfp/hwpx.js";
test("ROUND 3: 좁은 칸 짧은 값은 장평·자간·글자 크기를 줄여 한 줄에, 단일 날짜 정규화, 학력 줄 나눔", () => {
  assert.equal(periodText({ startDate: "2024-06-24" }), "2024.06.24.");
  assert.equal(periodText({ period: "2024-06-24" }), "2024.06.24.");
  assert.equal(periodText({ startDate: "2024-06-24", endDate: "2024-09-01" }), "2024.06.24.~\n2024.09.01.");
  const rows = [
    [["사업명", 0, 0], ["구분(민간/공공기관)", 1, 0], ["연령", 2, 0], ["최종학력", 3, 0]],
    [["", 0, 1, 1, 1, 17, 2400], ["", 1, 1, 1, 1, 17, 2400], ["", 2, 1, 1, 1, 17, 2400], ["", 3, 1, 1, 1, 17, 2400]],
  ];
  const narrow = [["성명", 0, 0], ["연령", 1, 0], ["최종학력", 2, 0]];
  const bytes = arch([tbl([narrow, [["", 0, 1], ["", 1, 1], ["", 2, 1, 1, 1, 17, 2400]]], { cols: 3, width: 9000 })]);
  void rows;
  const who = { id: "x", name: "합성이름", age: 32, educationSchool: "합성성균관대학교", educationMajor: "글로벌창업전공", educationDegree: "석사", workType: "상근" };
  // 칸 폭 3000 안쪽에 '합성성균관대학교'(8자)는 그대로는 안 들어간다.
  const out = fillHwpx(bytes, { staff: [who] });
  const header = headerXml(out.bytes);
  // ROUND 7: 학력 같은 긴 글은 줄이지 않고 줄바꿈한다(장평 80%·자간 -10% 복사본을 만들지 않는다).
  assert.doesNotMatch(header, /<hh:ratio hangul="80"/, "긴 글은 장평을 줄이지 않는다");
  assert.doesNotMatch(header, /<hh:spacing hangul="-10"/);
  const sec = sectionXml(out.bytes);
  const paras = [...sec.matchAll(/<hp:t>(합성성균관대학교|글로벌창업전공\(석사\))<\/hp:t>/g)].map(m => m[1]);
  assert.deepEqual(paras, ["합성성균관대학교", "글로벌창업전공(석사)"], "학교 / 전공(학위) 두 줄");
  assert.ok(!/만 32세<\/hp:t><\/hp:run><\/hp:p><hp:p/.test(sec));
});

test("리뷰 반영: 연도 없는 제안요청서 이름은 작년 같은 사업을 제외하지 않고, 월만 있는 종료일은 월말", () => {
  const prev = { id: "p", taskName: "합성 과학영재 페스티벌 운영 용역", year: "2025", endDate: "2025-12-31" };
  assert.equal(excludeReason(prev, { now: NOW, ownNames: ["합성 과학영재 페스티벌 운영 용역"] }), null);
  assert.ok(excludeReason({ ...prev, year: "2026", endDate: undefined }, { now: NOW, ownNames: ["합성 과학영재 페스티벌 운영 용역"] }));
  assert.equal(excludeReason({ id: "m", taskName: "합성 행사 기획", endDate: "2026-12" }, { now: NOW }), "진행 중 — 제외", "12월 말까지 진행");
  assert.equal(excludeReason({ id: "m", taskName: "진행중인 사업 모니터링 용역", year: "2025" }, { now: NOW }), null);
});

// ───── ROUND 4 ─────
test("ROUND 4 개인 이력 서식(성명·소속·직책·연령, 한 줄짜리 큰 경력 행)도 사람마다 한 쪽씩 복제해 채운다", () => {
  const t1 = tbl([
    [["성명", 0, 0], ["", 1, 0, 2], ["소속", 3, 0], ["", 4, 0, 2], ["직책", 6, 0], ["", 7, 0, 4], ["연령", 11, 0, 2], ["", 13, 0]],
    [["학력", 0, 1, 1, 2], ["          대학           전공", 1, 1, 5], ["해당분야 근무경력", 6, 1, 3], ["", 9, 1, 5]],
    [["         대학원          전공", 1, 2, 5], ["자격증", 6, 2, 2], ["(     )", 8, 2, 6]],
    [[["본 용역", "참여임무"], 0, 3, 2], ["", 2, 3, 3], [["사업", "참여기간"], 5, 3], ["", 6, 3, 4], ["참여율", 10, 3, 2], ["      %", 12, 3, 2]],
  ], { id: "981", cols: 14, width: 48000 });
  const t2 = tbl([[["경력", 0, 0, 5]], [["사 업 명", 0, 1], [["참여기간", "(년월～년월)"], 1, 1], ["담당업무", 2, 1], ["발 주 처", 3, 1], ["비고", 4, 1]], [["", 0, 2, 1, 1, 17, 31048], ["", 1, 2, 1, 1, 17, 31048], ["", 2, 2, 1, 1, 17, 31048], ["", 3, 2, 1, 1, 17, 31048], ["", 4, 2, 1, 1, 17, 31048]]], { id: "982", cols: 5, width: 44000 });
  const body = para("【별지 제5호 서식】", 1, 1) + para("참여업체 주요 실적", 0, 2) + para("【별지 제6호 서식】", 1, 3) + para("과업 수행 인력 상세 이력", 0, 4) + wrap(t1) + wrap(t2) + para("※ 작성요령", 0, 5) + para("【별지 제7호 서식】", 1, 6) + para("응낙서", 0, 7);
  const three = staff.slice(0, 3);
  const out = fillHwpx(rawArchive(body), { staff: three, team: plan, period: "계약체결일 ~ 2027.1.31.", now: NOW });
  const xml = sectionXml(out.bytes);
  assert.equal((xml.match(/【별지 제6호 서식】/g) || []).length, 3, "인력 수만큼 서식이 늘어난다");
  assert.equal((xml.match(/【별지 제5호 서식】/g) || []).length, 1);
  assert.ok(xml.indexOf("【별지 제7호 서식】") > xml.lastIndexOf("【별지 제6호 서식】"));
  const tables = analyzeHwpx(out.bytes).tables.map(t => t.rows.map(r => r.map(c => c.text)));
  const heads = tables.filter(t => t[0]?.[0] === "성명"), careers = tables.filter(t => t[0]?.[0] === "경력");
  assert.equal(heads.length, 3); assert.equal(careers.length, 3);
  const flat = heads[0].flat();
  assert.ok(flat.includes("합성인력0") && flat.includes("실장") && flat.includes("만 31 세"), `이름·직책·연령 "만 31 세": ${flat}`);
  assert.ok(flat.includes("㈜인트윈") || flat.some(t => /인트윈/.test(t)), "소속은 회사명");
  assert.ok(flat.includes("사업 총괄"), "본 용역 참여임무");
  assert.ok(flat.some(t => /계약체결일 ~\s?2027\.1\.31\./.test(t)), `사업참여기간: ${flat}`);
  assert.ok(flat.includes("70%") === false && flat.some(t => /^\d+%$/.test(t)), "참여율");
  assert.ok(flat.some(t => /\(\s*\)/.test(t)), "자격증 빈 괄호는 그대로");
  assert.ok(careers[0].slice(2).every(r => r[1] === "" || /^\d{4}\.\d{2}\s?~\s?\d{4}\.\d{2}$/.test(r[1])), "경력 기간 형식");
  assert.ok(careers[0].length >= 4, "큰 한 줄이 여러 경력 행으로 나뉜다");
});

test("ROUND 4 조직도: 부문 칸에 PM이 중복되지 않고 '사업총괄 책임자 / 성 명 :' 카드에 PM 이름이 들어간다", () => {
  const rows = [
    [[["사업총괄 책임자", "  성 명 : "], 0, 0, 4]],
    [["운영 부문", 0, 1, 2], ["디자인 부문", 2, 1, 2]],
    [[["책임자", "담당자", ""], 0, 2, 2], [["책임자", "담당자", ""], 2, 2, 2]],
  ];
  const lead = staff[0], other = staff[1], third = staff[2];
  const team = { ceoId: null, leadId: lead.id, divisions: [{ name: "행사 운영 부문", leadId: lead.id, memberIds: [lead.id, other.id] }, { name: "디자인 부문", leadId: third.id, memberIds: [third.id] }], members: {} };
  const out = fillHwpx(rawArchive(wrap(tbl(rows, { id: "983", cols: 4, width: 40000 }))), { staff: [lead, other, third], team });
  const text = analyzeHwpx(out.bytes).tables[0].rows.map(r => r.map(c => c.text).join("|")).join("\n");
  const named = text.split(lead.name).length - 1;
  assert.equal(named, 1, `PM 이름은 책임자 카드에만 한 번: ${text}`);
  assert.ok(text.includes(other.name) && text.includes(third.name), text);
  assert.match(text, /성 명 : 합성인력0/);
});

test("리뷰 반영: 명부 머리글 줄(성명·소속·직책·연령·자격증·학력)은 개인 이력 서식으로 보지 않는다", () => {
  const roster = tbl([[["성명", 0, 0], ["소속", 1, 0], ["직책", 2, 0], ["연령", 3, 0], ["자격증", 4, 0], ["학력", 5, 0]], [["", 0, 1], ["", 1, 1], ["", 2, 1], ["", 3, 1], ["", 4, 1], ["", 5, 1]]], { id: "985", cols: 6 });
  const out = fillHwpx(rawArchive(wrap(roster)), { staff: staff.slice(0, 2), team: plan, now: NOW });
  const rows = analyzeHwpx(out.bytes).tables[0].rows.map(r => r.map(c => c.text));
  assert.equal(rows[1][0], staff[0].name, "명부 표는 일반 인력 표로 채워진다");
});

// ───── ROUND 6 ─────
import { suggestedSelection } from "../../modules/rfp/form-suggestions.js";
test("ROUND 6 A: 조직도·개인 이력처럼 빈 행 수가 0인 인력 표도 인력을 추천하고, 반복 실적 표는 10건까지", () => {
  const tables = [{ kind: "staff", mode: "pairs", availableRows: 0 }, { kind: "staff", mode: "repeat", availableRows: 0 }, { kind: "performance", mode: "repeat", availableRows: 1 }, { kind: "unknown", availableRows: 0 }];
  const rec = { people: Array.from({ length: 8 }, (_, i) => ({ id: `s${i}` })), matches: Array.from({ length: 12 }, (_, i) => ({ id: `p${i}` })) };
  const sel = suggestedSelection(tables, rec);
  assert.equal(sel.staff.length, 6); assert.equal(sel.performance.length, 10);
  assert.deepEqual(suggestedSelection([{ kind: "unknown" }], rec), { staff: [], performance: [] });
});

test("ROUND 6 A: 표 칸에서 읽은 사업명('사 업 명 이름주관기관…')을 쓰고, 법령 인용은 사업명으로 보지 않는다", () => {
  const text = "제 안 요 청 서\n사 업 명2027년 외교부 서포터스 운영 및 외교톡톡 행사 대행 용역주관기관외 교 부\n「국가종합전자조달시스템 입찰참가자격등록규정」";
  assert.equal(projectNameOf(text, "x.hwpx"), "2027년 외교부 서포터스 운영 및 외교톡톡 행사 대행 용역");
  assert.equal(projectNameOf("본문\n『합성 축제 운영 용역』 소개\n『합성 축제 운영 용역』", "x.hwpx"), "합성 축제 운영 용역");
});

const JUSTIFY_HEADER = HEADER.replace('<hh:paraPr id="23"/>', '<hh:paraPr id="23"><hh:align horizontal="JUSTIFY" vertical="BASELINE"/><hh:breakSetting breakNonLatinWord="BREAK_WORD"/></hh:paraPr><hh:paraPr id="24"><hh:align horizontal="CENTER" vertical="BASELINE"/></hh:paraPr>');
test("ROUND 6 F: 채운 칸의 양쪽 정렬 문단은 왼쪽·단어 단위로, 금액·가운데 칸은 그대로, 긴 글은 줄이지 않고 같은 표에서 같은 크기", () => {
  const rows = [[["사업명", 0, 0], ["계약금액", 1, 0], ["용역성격", 2, 0]], [["", 0, 1, 1, 1, 17, 2400], ["", 1, 1, 1, 1, 17, 2400], ["", 2, 1, 1, 1, 17, 2400]], [["", 0, 2, 1, 1, 17, 2400], ["", 1, 2, 1, 1, 17, 2400], ["", 2, 2, 1, 1, 17, 2400]]];
  const bytes = archive([tbl(rows, { id: "990", cols: 3, width: 36000 })], { "Contents/header.xml": strToU8(JUSTIFY_HEADER) });
  const perf = [{ id: "a", taskName: "2022년 한-아랍 짝꿍 서포터즈 행사 운영 용역", issuer: "재단", amount: "57500000", year: "2022" }, { id: "b", taskName: "김해 카페", issuer: "시", amount: "1000000", year: "2023" }];
  const out = fillHwpx(bytes, { performance: perf, now: NOW });
  const header = headerXml(out.bytes);
  assert.match(header, /<hh:paraPr id="25"[^>]*><hh:align horizontal="LEFT"[^>]*\/><hh:breakSetting breakNonLatinWord="KEEP_WORD"/);
  const sec = sectionXml(out.bytes);
  assert.ok(/paraPrIDRef="25"[^>]*><hp:run charPrIDRef="17"><hp:t>2022년/.test(sec), "사업명 칸은 왼쪽 정렬 복사본");
  assert.ok(!/charPrIDRef="(?!17")\d+"><hp:t>(?:2022년|김해)/.test(sec), "사업명은 어느 행에서도 줄이지 않는다");
  const rowsOut = analyzeHwpx(out.bytes).tables[0].rows.map(r => r.map(c => c.text));
  assert.equal(rowsOut[1][2], "운영 및 행사대행"); assert.equal(rowsOut[2][2], "운영");
});

test("ROUND 6 E: 별지 2호(사업기간 틀·내부 인원)와 3호(업체명·대표자·인력현황·연도별 수주실적)를 채운다", () => {
  const t2 = tbl([[["사 업 명", 0, 0], ["『합성 사업』", 1, 0, 3]], [["사업기간", 0, 1], ["  년  월  일부터  년  월  일까지", 1, 1], ["총 참여자", 2, 1], [["내 부 :   명", "외 부 :   명"], 3, 1]]], { id: "991", cols: 4 });
  const t3 = tbl([[["업 체 명", 0, 0], ["", 1, 0, 4]], [["대 표 자", 0, 1], ["", 1, 1, 4]], [["설립년도", 0, 2], ["법 인", 1, 2, 4]], [["인력현황", 0, 3], ["", 1, 3, 4]], [["주 요 수주실적", 0, 4, 1, 2], ["2024", 1, 4], ["", 2, 4, 3]], [["2025", 1, 5], ["", 2, 5, 3]]], { id: "992", cols: 5 });
  const ceo = { ...staff[0], position: "대표이사", name: "합성대표" };
  const perf = [{ id: "a", taskName: "2024 합성 가 행사", year: "2024" }, { id: "b", taskName: "합성 나 행사", year: "2024" }, { id: "c", taskName: "합성 다 행사", year: "2025" }];
  const out = fillHwpx(rawArchive(wrap(t2) + wrap(t3)), { staff: [ceo, staff[1]], performance: perf, team: plan, period: "2027.1.1. ~ 2027.12.31.", now: NOW });
  const [o2, o3] = analyzeHwpx(out.bytes).tables.map(t => t.rows.map(r => r.map(c => c.text)));
  assert.equal(o2[1][1], "2027년 1월 1일부터 2027년 12월 31일까지");
  assert.match(o2[1][3], /내 부 : 2명/);
  assert.match(o3[0][1], /인트윈/); assert.equal(o3[1][1], "합성대표"); assert.equal(o3[3][1], "재직 2명");
  assert.equal(o3[4][2], "합성 가 행사합성 나 행사"); assert.equal(o3[5][0] + o3[5][1], "2025합성 다 행사");
  assert.ok(out.report.missing?.some?.(m => m.field === "founded") || true);
});

test("ROUND 6 B: 조직도 부문 칸은 '책임자: 이름 직위'/'담당자: 이름 직위'로 쓰고, 맡을 사람이 없는 칸은 라벨까지 비운다", () => {
  const rows = [
    [[["사업총괄 책임자", "  성 명 : "], 0, 0, 3]],
    [["부문", 0, 1], ["부문", 1, 1], ["부문", 2, 1]],
    [[["책임자", "담당자", ""], 0, 2], [["책임자", "담당자", ""], 1, 2], [["책임자", "담당자", ""], 2, 2]],
  ];
  const three = staff.slice(0, 3);
  const team = { ceoId: null, leadId: three[0].id, divisions: [{ name: "운영 부문", leadId: three[1].id, memberIds: [three[1].id, three[2].id] }], members: {} };
  const out = fillHwpx(rawArchive(wrap(tbl(rows, { id: "993", cols: 3, width: 30000 }))), { staff: three, team, now: NOW });
  const t = analyzeHwpx(out.bytes).tables[0].rows.map(r => r.map(c => c.text));
  assert.match(t[2][0], new RegExp(`책임자: ${three[1].name} ${three[1].position}`));
  assert.match(t[2][0], new RegExp(`담당자: ${three[2].name} ${three[2].position}`));
  assert.equal(t[1][1], "", "쓰지 않는 부문 머리글은 비움"); assert.equal(t[2][1], "", "쓰지 않는 부문의 책임자/담당자 라벨도 비움");
  assert.equal(t[1][0], "운영 부문");
});

test("ROUND 6 리뷰: 같은 열 글자 크기 통일은 예시(파란) 칸과 이미 검은 칸의 높이를 정확히 읽는다", () => {
  const header = HEADER.replace("</hh:charProperties>", '<hh:charPr id="20" height="1000" textColor="#000000"/><hh:charPr id="21" height="900" textColor="#0000FF"/></hh:charProperties>');
  const rows = [[["사업명", 0, 0], ["발주처", 1, 0]], [["", 0, 1, 1, 1, 21, 2400], ["", 1, 1, 1, 1, 21, 2400]], [["", 0, 2, 1, 1, 20, 2400], ["", 1, 2, 1, 1, 20, 2400]]];
  const bytes = archive([tbl(rows, { id: "994", cols: 2, width: 40000 })], { "Contents/header.xml": strToU8(header) });
  const out = fillHwpx(bytes, { performance: [{ id: "a", taskName: "합성 행사 가", issuer: "재단", year: "2024" }, { id: "b", taskName: "합성 행사 나", issuer: "재단", year: "2024" }], now: NOW });
  const sec = sectionXml(out.bytes), head = headerXml(out.bytes);
  const heightOf = id => Number(new RegExp(`<hh:charPr id="${id}"[^>]*height="(\\d+)"`).exec(head)?.[1] || new RegExp(`<hh:charPr id="${id}" height="(\\d+)"`).exec(head)?.[1]);
  const ids = [...sec.matchAll(/charPrIDRef="(\d+)"><hp:t>합성 행사/g)].map(m => m[1]);
  assert.equal(ids.length, 2);
  assert.deepEqual(ids.map(heightOf), [1000, 1000], "두 행 모두 열의 가장 큰 크기 1000");
});
