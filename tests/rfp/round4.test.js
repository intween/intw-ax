// ROUND 4: 업로드 거부 규칙(스크립트 스텁·큰 그림), 개인 이력 서식 일반화, 조직도 PM 중복·책임자 카드, 사업기간 읽기. 합성 데이터만 쓴다.
import test from "node:test";
import assert from "node:assert/strict";
import { strToU8, strFromU8, unzipSync } from "fflate";
import { analyzeHwpx, fillHwpx, readHwpxArchive } from "../../modules/rfp/hwpx.js";
import { ruleTeamPlan, sanitizeTeamPlan, shortWorks } from "../../modules/rfp/team-plan.js";
import { periodOf } from "../../modules/rfp/service.js";
import { archive } from "./fixtures.js";

const utf16 = text => { const out = new Uint8Array(2 + text.length * 2); out[0] = 0xff; out[1] = 0xfe; [...text].forEach((ch, i) => { out[2 + i * 2] = ch.charCodeAt(0) & 255; out[3 + i * 2] = ch.charCodeAt(0) >> 8; }); return out; };
const STUB = "var Documents = XHwpDocuments;\r\nvar Document = Documents.Active_XHwpDocument;\r\nfunction OnDocument_New()\r\n{\r\n\t//todo : \r\n}\r\n";
const base = (extra = {}) => archive(["<hp:p id=\"1\"><hp:run><hp:t>본문</hp:t></hp:run></hp:p>"], extra);
const failsWith = (bytes, re) => assert.throws(() => readHwpxArchive(bytes, { fileName: "x.hwpx" }), re);

test("한컴 기본 Scripts 스텁(빈 OnDocument_New)은 허용하고, 실제 코드는 항목 이름과 함께 거부한다", () => {
  const ok = base({ "Scripts/headerScripts.js": utf16(STUB), "Scripts/sourceScripts.js": strToU8("function OnDocument_New()\n{\n}\n") });
  const a = readHwpxArchive(ok, { fileName: "x.hwpx" });
  assert.ok(a.files.has("Scripts/headerScripts.js"));
  failsWith(base({ "Scripts/headerScripts.js": utf16("var s = new ActiveXObject('WScript.Shell'); s.Run('calc');") }), /항목: Scripts\/headerScripts\.js/);
  failsWith(base({ "Scripts/sourceScripts.js": strToU8("function OnDocument_New(){ Documents.Close(); }") }), /항목: Scripts\/sourceScripts\.js/);
  failsWith(base({ "Scripts/evil.js": strToU8("function a(){}") }), /항목: Scripts\/evil\.js/);
  failsWith(base({ "BinData/oleObject1.ole": new Uint8Array([1, 2, 3]), "Embeddings/x.bin": new Uint8Array([1]) }), /항목: (BinData\/oleObject1\.ole|Embeddings\/x\.bin)/);
  failsWith(base({ "_xmlsignatures/sig1.xml": strToU8("<a/>") }), /항목: _xmlsignatures\/sig1\.xml/);
});

test("압축이 아주 잘 되는 그림(BinData)은 받고, XML이나 전체 크기 폭탄은 이름과 함께 거부한다", () => {
  const bmp = new Uint8Array(4 * 1024 * 1024); // 0으로만 된 4MB 그림은 압축률이 1000배를 넘는다.
  readHwpxArchive(base({ "BinData/image2.bmp": bmp, "BinData/image3.bmp": bmp, "BinData/image4.bmp": bmp }), { fileName: "x.hwpx" });
  failsWith(base({ "Contents/extra.xml": new Uint8Array(4 * 1024 * 1024) }), /압축 비율.*항목: Contents\/extra\.xml/);
  failsWith(base({ "BinData/huge.bmp": new Uint8Array(49 * 1024 * 1024) }), /압축 해제 크기.*항목: BinData\/huge\.bmp/);
  failsWith(base({ "Contents/notmedia.png": new Uint8Array(4 * 1024 * 1024) }), /압축 비율/);
});

test("사업기간: 서식 안의 '사업기간 년 월 일부터' 빈 틀은 건너뛰고 본문 값을 읽는다", () => {
  assert.equal(periodOf("사업기간 : 2027년 1월 1일부터 12월 31일까지 (12개월)\n사업기간\n년 월 일부터 년 월 일까지"), "2027.1.1. ~ 2027.12.31.");
  assert.equal(periodOf("사업기간\n년 월 일부터\n"), "");
  assert.equal(periodOf("사업기간: 계약체결일∼2027.1.31"), "계약체결일 ~ 2027.1.31");
});

test("사업책임자(PM)는 부문 책임자·구성원에 중복해 넣지 않는다", () => {
  const staff = [{ id: "a" }, { id: "b" }, { id: "c" }];
  const plan = sanitizeTeamPlan({ leadId: "a", divisions: [{ name: "행사 운영 부문", leadId: "a", memberIds: ["a", "b", "c"] }, { name: "홍보 부문", leadId: "a", memberIds: ["a"] }] }, staff);
  assert.equal(plan.divisions.length, 1, "PM뿐인 부문은 없앤다");
  assert.equal(plan.divisions[0].leadId, "b");
  assert.deepEqual(plan.divisions[0].memberIds, ["b", "c"]);
});

test("shortWorks: 대표 사업명은 14자 안쪽, 나머지는 '외 N건'", () => {
  assert.match(shortWorks(["2025 가상융합서비스 개발자 경진대회 성과 확산 용역", "b"]), /^.{1,14} 외 1건$/);
  assert.equal(shortWorks(["합성 행사"]), "합성 행사");
});

test("리뷰 반영: 연도 넘김·설명형 사업기간, @cc_on 주석 스크립트 거부", () => {
  assert.equal(periodOf("사업기간: 2026년 12월 1일부터 1월 31일까지"), "2026.12.1. ~ 2027.1.31.");
  assert.equal(periodOf("사업기간: 계약일로부터 6개월"), "계약일로부터 6개월");
  failsWith(base({ "Scripts/headerScripts.js": strToU8("/*@cc_on WScript.Echo(1) @*/ function a(){}") }), /항목: Scripts\/headerScripts\.js/);
});
