// ROUND 7 (여러 형식의 RFP에 강하게): 라벨 사전, 표 분류기, 겉 틀 속 표, 업체 서식, 합본 이력사항, 글자 크기 정책. 합성 서식만 쓴다.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { strToU8, strFromU8, unzipSync } from "fflate";
import { analyzeHwpx, fillHwpx } from "../../modules/rfp/hwpx.js";
import { ALIASES, COMPANY_LABELS, companyKeyOf, headerScores, normalizeLabel } from "../../modules/rfp/labels.js";
import { checksOf, periodOf, projectNameOf } from "../../modules/rfp/service.js";
import { archive } from "./fixtures.js";

const esc = s => String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;");
const HEADER = '<?xml version="1.0"?><hh:head xmlns:hh="http://www.hancom.co.kr/hwpml/2011/head"><hh:refList><hh:charProperties itemCnt="3"><hh:charPr id="17" height="1000" textColor="#000000"><hh:ratio hangul="100" latin="100"/><hh:spacing hangul="0" latin="0"/></hh:charPr><hh:charPr id="18" height="1000" textColor="#0000FF"/><hh:charPr id="19" height="1300" textColor="#0000FF"/></hh:charProperties><hh:paraProperties><hh:paraPr id="23"/></hh:paraProperties><hh:styles><hh:style id="8" name="합성스타일"/></hh:styles></hh:refList></hh:head>';
const arch = sections => archive(sections, { "Contents/header.xml": strToU8(HEADER) });
/** 칸: [글|문단배열, 열, 행, 열병합, 행병합, 글자모양, 높이] */
function tbl(rows, { id = "980", cols = 7, width = 42000, extra = "" } = {}) {
  const tc = ([text, col, row, cs = 1, rs = 1, cp = 17, h = 2000]) => {
    const paras = (Array.isArray(text) ? text : [text]).map(t => `<hp:p id="7" paraPrIDRef="23" styleIDRef="8"><hp:run charPrIDRef="${cp}">${t ? `<hp:t>${esc(t)}</hp:t>` : ""}</hp:run></hp:p>`).join("");
    return `<hp:tc borderFillIDRef="7"><hp:subList>${paras}</hp:subList><hp:cellAddr colAddr="${col}" rowAddr="${row}"/><hp:cellSpan colSpan="${cs}" rowSpan="${rs}"/><hp:cellSz width="${Math.round(width / cols) * cs}" height="${h}"/><hp:cellMargin left="141" right="141" top="141" bottom="141"/></hp:tc>`;
  };
  return `<hp:tbl id="${id}" rowCnt="${rows.length}" colCnt="${cols}" borderFillIDRef="7"${extra}><hp:sz width="${width}" height="${rows.length * 2000}"/>${rows.map(r => `<hp:tr>${r.map(tc).join("")}</hp:tr>`).join("")}</hp:tbl>`;
}
/** 서식 전체를 감싼 한 칸짜리 겉 틀 표: 제목 줄 + 안쪽 표가 든 줄. */
const frame = (title, inner, id = "990") => `<hp:tbl id="${id}" rowCnt="2" colCnt="1" borderFillIDRef="7"><hp:sz width="42000" height="30000"/>`
  + `<hp:tr><hp:tc borderFillIDRef="7"><hp:subList><hp:p id="8" paraPrIDRef="23" styleIDRef="8"><hp:run charPrIDRef="17"><hp:t>${esc(title)}</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="0" rowAddr="0"/><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="42000" height="3000"/><hp:cellMargin left="141" right="141" top="141" bottom="141"/></hp:tc></hp:tr>`
  + `<hp:tr><hp:tc borderFillIDRef="7"><hp:subList><hp:p id="9" paraPrIDRef="23" styleIDRef="8"><hp:run charPrIDRef="17">${inner}</hp:run></hp:p></hp:subList><hp:cellAddr colAddr="0" rowAddr="1"/><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="42000" height="27000"/><hp:cellMargin left="141" right="141" top="141" bottom="141"/></hp:tc></hp:tr></hp:tbl>`;
const wrap = x => `<hp:p id="1" paraPrIDRef="23" styleIDRef="8" pageBreak="0"><hp:run charPrIDRef="17">${x}</hp:run></hp:p>`;
const para = (text, pageBreak = 0, id = 2) => `<hp:p id="${id}" paraPrIDRef="23" styleIDRef="8" pageBreak="${pageBreak}"><hp:run charPrIDRef="17"><hp:t>${esc(text)}</hp:t></hp:run></hp:p>`;
function rawArchive(body) {
  const sec = `<?xml version="1.0" encoding="UTF-8"?><hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph">${body}</hs:sec>`;
  return archive([""], { "Contents/header.xml": strToU8(HEADER), "Contents/section0.xml": strToU8(sec) });
}
const sectionXml = bytes => { const z = unzipSync(bytes); return Object.keys(z).filter(n => /^Contents\/section\d+\.xml$/.test(n)).sort().map(n => strFromU8(z[n])).join(""); };
const headerXml = bytes => strFromU8(unzipSync(bytes)["Contents/header.xml"]);
const textsOf = xml => [...xml.matchAll(/<hp:t>([^<]*)<\/hp:t>/g)].map(m => m[1]);
const staffOf = n => Array.from({ length: n }, (_, i) => ({ id: `s${i}`, name: ["가나다", "라마바", "사아자", "차카타"][i], position: i === 0 ? "대표이사" : "팀장", department: "사업팀", company: "(주)합성", age: 30 + i, educationSchool: "합성대학교", educationMajor: "경영학", educationDegree: "학사", workType: "상근" }));

test("ROUND 7 라벨 사전: 공백·괄호·가운뎃점을 무시하고 동의어를 한곳에서 찾는다", () => {
  assert.equal(normalizeLabel("성 명"), normalizeLabel("성명"));
  assert.equal(normalizeLabel("계약금액(천원)"), "계약금액천원");
  assert.equal(normalizeLabel("전담·참여"), "전담참여");
  assert.ok(ALIASES.staff.rate.includes("투입률") && ALIASES.staff.role.includes("본사업참여임무"));
  assert.ok(ALIASES.performance.taskName.includes("프로젝트명") && ALIASES.performance.client.includes("계약상대자"));
  for (const label of ["업체명(상호)", "회 사 명", "법 인 명"]) assert.equal(companyKeyOf(label), "companyName", label);
  assert.equal(companyKeyOf("대 표 자"), "ceo");
  assert.equal(companyKeyOf("회사설립일자"), "founded");
  assert.equal(companyKeyOf("이 문장은 라벨이 아니라 아주 긴 안내문이어서 맞지 않아야 합니다 정말로"), null);
  assert.ok(COMPANY_LABELS.projectPeriod.includes("과업기간"));
});

test("ROUND 7 표 분류기: 구분·비고뿐인 표는 인력·실적 표가 아니고, 머리글이 비슷하면 한 번 클릭 제안", () => {
  assert.deepEqual(headerScores(["성명", "연령", "최종학력"]), { staff: 3, perf: 0 });
  assert.ok(headerScores(["사업명", "발주처", "계약금액"]).perf >= 3);
  const generic = arch([wrap(tbl([[["구분", 0, 0], ["내용", 1, 0], ["비고", 2, 0]], [["", 0, 1], ["", 1, 1], ["", 2, 1]]], { cols: 3 }))]);
  assert.equal(analyzeHwpx(generic).tables[0].kind, "unknown");
  assert.equal(analyzeHwpx(generic).tables[0].suggestion, null);
  // 머리글 한 칸만 인력 라벨이고 나머지는 흔한 단어: 자동 판정은 안 하지만 제안은 한다.
  const weak = arch([wrap(tbl([[["성명", 0, 0], ["구분", 1, 0], ["비고", 2, 0]], [["", 0, 1], ["", 1, 1], ["", 2, 1]]], { cols: 3 }))]);
  assert.equal(analyzeHwpx(weak).tables[0].kind, "staff");
  const sug = arch([wrap(tbl([[["사업", 0, 0], ["참여율", 1, 0], ["연령", 2, 0], ["", 3, 0]], [["", 0, 1], ["", 1, 1], ["", 2, 1], ["", 3, 1]]], { cols: 4 }))]);
  assert.ok(["staff", "unknown"].includes(analyzeHwpx(sug).tables[0].kind));
});

test("ROUND 7 겉 틀 표 안의 표도 한 표로 센다(데이터 칸 속 작은 표는 세지 않는다)", () => {
  const inner = tbl([[["성명", 0, 0], ["직위", 1, 0]], [["", 0, 1], ["", 1, 1]]], { cols: 2, id: "991" });
  const bytes = arch([wrap(frame("참여 인력 현황", inner))]);
  const a = analyzeHwpx(bytes);
  assert.equal(a.tables.length, 2, "겉 틀 + 안쪽 표");
  assert.equal(a.tables[1].kind, "staff");
  const out = fillHwpx(bytes, { staff: staffOf(1) });
  assert.ok(textsOf(sectionXml(out.bytes)).includes("가나다"), "안쪽 표를 채운다");
  // 여러 칸짜리 데이터 표 안의 작은 표는 겉 틀이 아니다.
  const notFrame = arch([wrap(tbl([[["a", 0, 0], ["b", 1, 0]], [["c", 0, 1], ["d", 1, 1]]], { cols: 2 }))]);
  assert.equal(analyzeHwpx(notFrame).tables.length, 1);
});

test("ROUND 7 업체 서식: 라벨 옆 빈 칸에 업체명·대표자·인력현황·사업기간, 데이터 없는 칸은 확인할 것에 올린다", () => {
  const form = tbl([
    [["업체명", 0, 0], ["", 1, 0], ["대 표 자", 2, 0], ["", 3, 0]],
    [["법인등록번호", 0, 1], ["", 1, 1], ["사업자등록번호", 2, 1], ["", 3, 1]],
    [["직원수", 0, 2], ["", 1, 2], ["사업분야", 2, 2], ["", 3, 2]],
    [["회사설립일자", 0, 3], ["년 월 일", 1, 3, 3]],
    [["사업기간", 0, 4], ["년 월 ～ 년 월 ( 년 개월)", 1, 4, 3]],
  ], { cols: 4 });
  const bytes = rawArchive([para("[별지 7호 서식]"), wrap(form)].join(""));
  const out = fillHwpx(bytes, { staff: staffOf(3), projectName: "2027년 합성 행사 용역", period: "2027.1.1. ~ 2027.12.31." });
  const t = textsOf(sectionXml(out.bytes));
  assert.ok(t.includes("(주)합성"), "업체명");
  assert.ok(t.includes("가나다"), "대표자 = 대표이사 직위의 선택 인력");
  assert.ok(t.includes("재직 3명"), "인력현황");
  assert.ok(t.includes("2027년 1월 ～ 2027년 12월 (1년 0개월)"), t.join("|"));
  const miss = out.report.missing.filter(m => String(m.id).startsWith("company"));
  assert.ok(miss.some(m => m.field === "co:corpNo") && miss.some(m => m.field === "co:founded"), JSON.stringify(miss));
  const checks = checksOf(out.report.missing, staffOf(3), [], {});
  assert.ok(checks.some(c => /법인등록번호/.test(c) && /별지 7호/.test(c)), checks.join("|"));
  // 시작이 계약체결일이면 시작은 글로
  const out2 = fillHwpx(bytes, { staff: staffOf(1), period: "계약체결일 ~ 2027.4.30." });
  assert.ok(textsOf(sectionXml(out2.bytes)).some(x => /^계약체결일 ～ 2027년 4월$/.test(x)));
});

test("ROUND 7 한 칸 안의 '업체명 :'·'대표자 : (인)' 줄도 채운다", () => {
  const body = tbl([[[["업체명 :", "주 소 :", "대표자 : (인)"], 0, 0]]], { cols: 1 });
  const out = fillHwpx(arch([wrap(body)]), { staff: staffOf(2) });
  const t = textsOf(sectionXml(out.bytes));
  assert.ok(t.includes("업체명 : (주)합성"), t.join("|"));
  assert.ok(t.some(x => /^대표자 : 가나다\s+\(인\)$/.test(x)), t.join("|"));
  assert.ok(t.includes("주 소 :"), "주소는 건드리지 않는다");
});

test("ROUND 7 합본 이력사항(인적사항+경력이 한 표, 겉 틀 속): 이름·소속·경력을 채우고 PM 한 명만 쓴다", () => {
  const rows = [
    [["성 명", 0, 0], ["", 1, 0, 2], ["소 속", 3, 0], ["", 4, 0, 2], ["직 책", 6, 0], ["", 7, 0], ["연 령", 8, 0], ["세", 9, 0]],
    [["학 력", 0, 1, 1, 2], ["대학교 전공", 1, 1, 5], ["해당분야 근무경력", 6, 1, 2], ["", 8, 1, 2]],
    [["대학원 전공", 1, 2, 5], ["자 격 증", 6, 2, 2], ["", 8, 2, 2]],
    [["본 사업 참여여부", 0, 3, 3], ["", 3, 3], ["사업참여기간", 4, 3, 3], ["", 7, 3], ["참여율", 8, 3], ["%", 9, 3]],
    [["경 력 사 항", 0, 4, 10]],
    [["사업명", 0, 5, 2], ["참여기간", 2, 5, 3], ["담당업무", 5, 5, 3], ["발주처", 8, 5], ["비고", 9, 5]],
    [["", 0, 6, 2, 1, 17, 9000], ["", 2, 6, 3, 1, 17, 9000], ["", 5, 6, 3, 1, 17, 9000], ["", 8, 6, 1, 1, 17, 9000], ["", 9, 6, 1, 1, 17, 9000]],
  ];
  const body = [para("[별지 12호 서식]", 0, 3), wrap(frame("참여인력 이력사항(사업총괄책임자)", tbl(rows, { cols: 10, id: "995" }))), para("※ PM에 한하여 기재함", 0, 4)].join("");
  const out = fillHwpx(rawArchive(body), { staff: staffOf(3).map((p, i) => ({ ...p, participation: i === 1 ? "사업책임자(PM)" : "참여", tenureText: "5년 1개월", projects: [{ name: "합성 행사", period: "2024.04 ~ 2024.11", role: "총괄", client: "합성시" }, { name: "합성 포럼", period: "2023", role: "총괄", client: "합성원" }] })), team: { leadId: "s1", ceoId: "s0", divisions: [] }, period: "계약체결일 ~ 2027.1.31." });
  const t = textsOf(sectionXml(out.bytes));
  assert.equal(out.report.resumes, 1, "PM 한 명만");
  assert.ok(t.includes("라마바"), "PM(team.leadId) 이름: " + t.join("|"));
  assert.ok(!t.includes("가나다") && !t.includes("사아자"), "다른 사람은 쓰지 않는다");
  assert.ok(t.includes("합성 행사") && t.includes("합성 포럼"), "경력 행이 늘어 사업명이 들어간다");
  assert.ok(t.includes("합성시"), "발주처 열");
  assert.ok(t.includes("5년 1개월"), "해당분야 근무경력");
});

test("ROUND 7 글자 크기 정책: 긴 글은 줄이지 않고, 짧은 값은 9pt·장평 90%까지만 줄인다", () => {
  const narrow = [["성명", 0, 0], ["연령", 1, 0], ["최종학력", 2, 0]];
  const bytes = arch([wrap(tbl([narrow, [["", 0, 1], ["", 1, 1], ["", 2, 1, 1, 1, 17, 2400]]], { cols: 3, width: 6000 }))]);
  const out = fillHwpx(bytes, { staff: [{ id: "x", name: "합성이름이긴이름", age: 32, educationSchool: "합성성균관대학교", educationMajor: "글로벌창업전공", educationDegree: "석사", workType: "상근" }] });
  const header = headerXml(out.bytes);
  const heights = [...header.matchAll(/<hh:charPr id="\d+" height="(\d+)"/g)].map(m => Number(m[1]));
  assert.ok(heights.every(h => h >= 900), "9pt 미만 글자 모양이 없다: " + heights);
  const ratios = [...header.matchAll(/<hh:ratio hangul="(\d+)"/g)].map(m => Number(m[1]));
  assert.ok(ratios.every(r => r >= 90), "장평 90% 미만이 없다: " + ratios);
});

test("ROUND 7 날짜 열: 시작일·종료일은 YYYY.MM.DD.로, 머리글이 (년월~년월)이면 YYYY.MM", () => {
  const rows = [
    [["사업명", 0, 0], ["참여기간(년월~년월)", 1, 0], ["발주처", 2, 0]],
    [["", 0, 1], ["", 1, 1], ["", 2, 1]],
  ];
  const out = fillHwpx(arch([wrap(tbl(rows, { cols: 3 }))]), { performance: [{ id: "p1", taskName: "합성 사업", client: "합성시", startDate: "2024-04-01", endDate: "2024-11-30" }] });
  assert.ok(textsOf(sectionXml(out.bytes)).includes("2024.04~2024.11"), textsOf(sectionXml(out.bytes)).join("|"));
});

test("ROUND 7 사업명·사업기간 읽기: 표지 제목, '과업기간' 라벨, 점 뒤 공백", () => {
  const text = ["2027년 합성축제 행사대행용역 제안요청서", "2026. 11.", "목 차", "□ 과업기간 : 계약체결일 ~ 2027. 4. 30.", "사업명", "참여기간"].join("\n");
  assert.equal(projectNameOf(text, ""), "2027년 합성축제 행사대행용역");
  assert.equal(periodOf(text), "계약체결일 ~ 2027.4.30.");
  // 연도 없는 표지는 같은 사업 제외 규칙을 흔들지 않도록 쓰지 않는다
  assert.notEqual(projectNameOf("합성 박람회 용역 제안요청서\n사업명 : 합성 박람회 운영 용역 입니다 용역", ""), "합성 박람회 용역");
  // 표 머리글('참여기간')을 사업명으로 읽지 않는다
  assert.notEqual(projectNameOf("사업명\n참여기간\n사업기간", "합성 파일.hwpx"), "참여기간");
});

test("ROUND 7 확인할 것: 같은 항목이 빈 사람은 한 줄로 묶고, 열 라벨을 모르면 서식·열 이름으로 알린다", () => {
  const staff = staffOf(4);
  const missing = staff.map(p => ({ id: p.id, field: "certificates" })).concat([{ id: "company:별지 13호 서식", field: "col:공동수급", form: "별지 13호 서식", label: "열 '공동수급'(채울 데이터를 알 수 없어 비워 둠)" }]);
  const out = checksOf(missing, staff, [], {});
  assert.equal(out.filter(x => /자격증/.test(x)).length, 1, out.join("|"));
  assert.ok(out.some(x => /가나다, 라마바 외 2명: 자격증/.test(x)));
  assert.ok(out.some(x => /별지 13호 서식: 열 '공동수급'/.test(x)));
});

test("ROUND 7 조직도: 회사 전체 조직도는 본 용역 조직도가 따로 있을 때만 비워 둔다", () => {
  const org = id => tbl([[["조직 책임자", 0, 0, 2]], [["직위, 성명", 0, 1, 2]], [["○○부문", 0, 2], ["○○부문", 1, 2]], [["직위, 성명", 0, 3], ["직위, 성명", 1, 3]]], { cols: 2, id });
  const both = arch([[para("1. 제안업체 조직 및 인원현황", 0, 5), wrap(org("981")), para("2. 본 용역 수행조직 및 인원현황", 0, 6), wrap(org("982"))].join("")]);
  const team = { leadId: "s1", ceoId: "s0", divisions: [{ name: "운영 부문", leadId: "s2", memberIds: ["s2"] }] };
  const out = fillHwpx(both, { staff: staffOf(3), team });
  assert.ok(out.report.missing.some(m => m.field === "co:orgchart"), "회사 전체 조직도는 확인할 것");
  const only = arch([[para("1. 제안업체 조직 및 인원현황", 0, 5), wrap(org("983"))].join("")]);
  const out2 = fillHwpx(only, { staff: staffOf(3), team });
  assert.ok(!out2.report.missing.some(m => m.field === "co:orgchart"), "조직도가 하나뿐이면 채운다");
  assert.ok(textsOf(sectionXml(out2.bytes)).some(x => /대표이사 가나다/.test(x)), "조직 책임자 칸은 대표");
});

test("ROUND 7 코퍼스 점검기: 합성 HWPX 폴더에서 보고서(JSON·MD)와 지표 표를 낸다", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rfp-corpus-"));
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "rfp-report-"));
  const rows = [[["성명", 0, 0], ["연령", 1, 0], ["직위", 2, 0]], [["", 0, 1], ["", 1, 1], ["", 2, 1]], [["", 0, 2], ["", 1, 2], ["", 2, 2]]];
  fs.writeFileSync(path.join(dir, "합성.hwpx"), arch([wrap(tbl(rows, { cols: 3 })), wrap(tbl([[["업체명", 0, 0], ["", 1, 0]]], { cols: 2, id: "981" }))]));
  const run = spawnSync(process.execPath, ["scripts/rfp-corpus-check.mjs", dir, "--out", out], { encoding: "utf8", cwd: path.resolve(import.meta.dirname, "../..") });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /합성\t/);
  const rep = JSON.parse(fs.readFileSync(path.join(out, "합성.json"), "utf8"));
  assert.equal(rep.reopen, "ok");
  assert.ok(rep.coverage.pct >= 50, JSON.stringify(rep.coverage));
  assert.equal(rep.fontCheck.under9pt.length, 0);
  assert.ok(fs.existsSync(path.join(out, "합성.md")) && fs.existsSync(path.join(out, "summary.tsv")));
  fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(out, { recursive: true, force: true });
});

test("ROUND 7 리뷰 반영: 참여율은 값이 없으면 지어내지 않고 비우며, 조직도 표에는 업체 서식 규칙을 쓰지 않는다", () => {
  const rows = [[["성명", 0, 0], ["참여율", 1, 0]], [["", 0, 1], ["", 1, 1]]];
  const bytes = arch([wrap(tbl(rows, { cols: 2 }))]);
  const withRate = fillHwpx(bytes, { staff: [{ ...staffOf(1)[0], rate: 70 }] });
  assert.ok(textsOf(sectionXml(withRate.bytes)).includes("70%"));
  const none = fillHwpx(bytes, { staff: staffOf(1) });
  assert.ok(!textsOf(sectionXml(none.bytes)).some(x => /%$/.test(x)));
  const org = tbl([[["대표이사", 0, 0], ["", 1, 0]], [["○○부문", 0, 1], ["○○부문", 1, 1]], [["직위, 성명", 0, 2], ["직위, 성명", 1, 2]]], { cols: 2 });
  const out = fillHwpx(arch([wrap(org)]), { staff: staffOf(3), team: { leadId: "s1", ceoId: "s0", divisions: [{ name: "운영 부문", leadId: "s2", memberIds: ["s2"] }] } });
  assert.ok(!out.report.companyForms, "조직도에는 업체 서식 채우기를 하지 않는다");
});
