// 세부계획안 채우기 회귀 테스트. 합성 문서만 쓴다(실제 세부계획안·사진 없음).
import test from "node:test";
import assert from "node:assert/strict";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { alignToOriginal, applyPlan, chunkUnits, outlineOf, planUnits } from "../../modules/plan/doc.js";
import { writePlanChunk } from "../../modules/plan/ai.js";
import { restoreBinaries, stripBinaries } from "../../modules/rfp/skeleton.js";

const NS = 'xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph"';
const noise = n => Uint8Array.from({ length: n }, (_, i) => (i * 2654435761 >>> 13) & 255);
const esc = s => String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;");
/** 문단: 조각 배열 [[글자모양, 글], ...] */
const para = segs => `<hp:p id="0" paraPrIDRef="1" styleIDRef="0">${segs.map(([cp, t]) => `<hp:run charPrIDRef="${cp}"><hp:t>${esc(t)}</hp:t></hp:run>`).join("")}<hp:linesegarray><hp:lineseg textpos="0"/></hp:linesegarray></hp:p>`;
const cellP = (t, row, col) => `<hp:tc><hp:subList>${para([[5, t]])}</hp:subList><hp:cellAddr colAddr="${col}" rowAddr="${row}"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>`;
const tablePara = `<hp:p id="0" paraPrIDRef="1" styleIDRef="0"><hp:run charPrIDRef="5"><hp:tbl id="1" rowCnt="2" colCnt="2"><hp:tr>${cellP("구분", 0, 0)}${cellP("내용", 0, 1)}</hp:tr><hp:tr>${cellP("1회차", 1, 0)}${cellP("오리엔테이션 및 합성 소개", 1, 1)}</hp:tr></hp:tbl></hp:run></hp:p>`;

function planDoc() {
  const body = [
    para([[1, "Ⅱ 세부 내용"]]),
    para([[1, "A1. 합성 기초교육"]]),
    para([[2, "  ❍ 목적 : "], [3, "합성 예비창업자의 기초 역량을 높인다"]]),
    para([[2, "  ❍ 대상 : "], [3, "합성 참가팀 10팀"]]),
    tablePara,
    para([[3, "·"]]),
  ].join("");
  const xml = `<?xml version="1.0" encoding="UTF-8"?><hs:sec ${NS}>${body}</hs:sec>`;
  return zipSync({
    mimetype: [strToU8("application/hwp+zip"), { level: 0 }],
    "version.xml": strToU8('<?xml version="1.0"?><version value="5.1"/>'),
    "Contents/header.xml": strToU8('<?xml version="1.0"?><hh:head xmlns:hh="http://www.hancom.co.kr/hwpml/2011/head"/>'),
    "Contents/content.hpf": strToU8('<?xml version="1.0"?><opf:package xmlns:opf="http://www.idpf.org/2007/opf"><opf:manifest/></opf:package>'),
    "META-INF/container.xml": strToU8('<?xml version="1.0"?><container/>'),
    "Contents/section0.xml": strToU8(xml),
    "BinData/image1.png": noise(5000),
    "Preview/PrvImage.png": noise(300),
  });
}

test("planUnits lists text paragraphs with table positions and skips symbols", () => {
  const units = planUnits(planDoc());
  assert.deepEqual(units.map(u => u.text), ["Ⅱ 세부 내용", "A1. 합성 기초교육", "❍ 목적 : 합성 예비창업자의 기초 역량을 높인다", "❍ 대상 : 합성 참가팀 10팀", "구분", "내용", "1회차", "오리엔테이션 및 합성 소개"]);
  const cell = units.find(u => u.text.startsWith("오리엔테이션"));
  assert.deepEqual([cell.table, cell.row, cell.col], [1, 1, 1]);
  assert.match(outlineOf(units), /A1\. 합성 기초교육\n❍ 목적/);
});

test("chunkUnits keeps every unit once and prefers heading cuts", () => {
  const units = Array.from({ length: 30 }, (_, i) => ({ id: `0:${i}`, text: i === 12 ? "A2. 다음 절" : "합성 문단 ".repeat(5) }));
  const chunks = chunkUnits(units, { count: 20, chars: 100000 });
  assert.equal(chunks.flat().length, 30);
  assert.equal(chunks[1][0].text, "A2. 다음 절");
});

test("alignToOriginal keeps the original indent and label spacing", () => {
  assert.equal(alignToOriginal("  ❍ 목적 : 예전 글", "❍ 목적 : 새 글"), "  ❍ 목적 : 새 글");
  assert.equal(alignToOriginal("  ❍ 목적 :  예전", "❍ 목적: 새"), "  ❍ 목적 :  새");
  assert.equal(alignToOriginal("다른 글", "완전히 새 글"), "완전히 새 글");
});

test("applyPlan rewrites only the body run, keeps the bold label run, and verifies", () => {
  const units = planUnits(planDoc());
  const purpose = units.find(u => u.text.startsWith("❍ 목적"));
  const cell = units.find(u => u.text.startsWith("오리엔테이션"));
  const { bytes, report } = applyPlan(planDoc(), [
    { id: purpose.id, text: "❍ 목적 : 한글 · 特殊 ①② 《확인》 & <꺾쇠> 문장" },
    { id: cell.id, text: "사전 진단\n및 팀 빌딩" },
    { id: "9:9", text: "없는 문단" },
  ]);
  assert.equal(report.changed, 2);
  const xml = strFromU8(unzipSync(bytes)["Contents/section0.xml"]);
  assert.match(xml, /<hp:run charPrIDRef="2"><hp:t> {2}❍ 목적 : <\/hp:t><\/hp:run><hp:run charPrIDRef="3"><hp:t>한글 · 特殊 ①② 《확인》 &amp; &lt;꺾쇠&gt; 문장<\/hp:t>/);
  assert.match(xml, /<hp:t>사전 진단 및 팀 빌딩<\/hp:t>/, "줄바꿈은 빈칸으로");
  assert.equal((xml.match(/linesegarray/g) || []).length, (9 - 2) * 2, "바꾼 두 문단만 줄 배치 정보를 지운다");
  const again = planUnits(bytes);
  assert.equal(again.find(u => u.id === purpose.id).text, "❍ 목적 : 한글 · 特殊 ①② 《확인》 & <꺾쇠> 문장");
  assert.doesNotMatch(JSON.stringify(again), /�/);
});

test("applyPlan accepts AI text whose label spacing differs from the original", () => {
  const units = planUnits(planDoc());
  const target = units.find(u => u.text.startsWith("❍ 대상"));
  const { bytes, report } = applyPlan(planDoc(), [{ id: target.id, text: "❍ 대상: 경기지역 예비창업자 20팀" }]);
  assert.equal(report.changed, 1);
  assert.equal(planUnits(bytes).find(u => u.id === target.id).text, "❍ 대상 : 경기지역 예비창업자 20팀", "원래 라벨 빈칸을 살린다");
});

test("a heading paragraph that also holds a shape gets new text and keeps the shape", () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?><hs:sec ${NS}><hp:p id="0" paraPrIDRef="1" styleIDRef="0"><hp:run charPrIDRef="1"><hp:rect id="5"><hp:sz width="10" height="10"/></hp:rect></hp:run><hp:run charPrIDRef="1"><hp:t>합성 기초교육</hp:t></hp:run></hp:p></hs:sec>`;
  const files = unzipSync(planDoc()); files["Contents/section0.xml"] = strToU8(xml);
  const doc = zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, [v, { level: k === "mimetype" ? 0 : 6 }]])));
  const [unit] = planUnits(doc);
  assert.equal(unit.text, "합성 기초교육");
  const out = strFromU8(unzipSync(applyPlan(doc, [{ id: unit.id, text: "통합 홍보기획" }]).bytes)["Contents/section0.xml"]);
  assert.match(out, /<hp:rect id="5">.*<hp:t>통합 홍보기획<\/hp:t>/);
});

test("applyPlan strips broken characters before writing", () => {
  const units = planUnits(planDoc());
  const target = units.find(u => u.text.startsWith("❍ 대상"));
  const { bytes } = applyPlan(planDoc(), [{ id: target.id, text: "❍ 대상 : 합성\u0007 20팀�" }]);
  assert.equal(planUnits(bytes).find(u => u.id === target.id).text, "❍ 대상 : 합성 20팀");
});

test("skeleton strips pictures for the server and restores them after filling", () => {
  const original = planDoc();
  const { bytes: skeleton, removed } = stripBinaries(original);
  assert.equal(removed, 5300);
  const names = Object.keys(unzipSync(skeleton));
  assert.equal(names[0], "mimetype");
  assert.ok(!names.some(n => n.startsWith("BinData/")));
  const target = planUnits(skeleton).find(u => u.text.startsWith("❍ 대상"));
  const { bytes: filled } = applyPlan(skeleton, [{ id: target.id, text: "❍ 대상 : 합성 30팀" }]);
  const restored = unzipSync(restoreBinaries(filled, original));
  assert.equal(restored["BinData/image1.png"].length, 5000);
  assert.match(strFromU8(restored["Contents/section0.xml"]), /합성 30팀/);
  assert.equal(Object.keys(restored)[0], "mimetype");
});

test("writePlanChunk sends paragraphs, keeps only ids of the chunk, and flattens newlines", async () => {
  let sent;
  const client = { beta: { messages: { create: async req => { sent = req; return { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ replacements: [{ id: "0:2", text: "❍ 목적 : 새\n목적" }, { id: "0:99", text: "남의 문단" }], notes: ["일정 확인 필요"] }) }] }; } } } };
  const units = planUnits(planDoc()).slice(0, 4);
  const out = await writePlanChunk({ mode: "refresh", topic: "합성 사업", direction: "온라인 중심", units }, { client });
  assert.deepEqual(out.replacements, [{ id: "0:2", text: "❍ 목적 : 새 목적" }]);
  assert.deepEqual(out.notes, ["일정 확인 필요"]);
  assert.match(sent.messages[0].content, /\[0:2\] ❍ 목적/);
  assert.match(sent.system[1].text, /<topic>합성 사업<\/topic>/);
  assert.deepEqual(sent.system[1].cache_control, { type: "ephemeral" });
  await assert.rejects(writePlanChunk({ mode: "nope", units }, { client }), /작성 방식/);
});

// 예시 문서 저장소: 가짜 Storage로 등록·목록·열기·삭제 흐름을 확인한다.
import { cleanName, commitUpload, listSamples, removeSample, sampleUrl, startUpload } from "../../modules/samples/store.js";
function fakeDb() {
  const files = new Map();
  const bucket = {
    download: async path => files.has(path) ? { data: new Blob([files.get(path)]) } : { error: { message: "Object not found", statusCode: "404" } },
    upload: async (path, body) => { files.set(path, body); return { data: { path } }; },
    createSignedUploadUrl: async path => ({ data: { signedUrl: `https://store.test/upload/${path}?token=t` } }),
    createSignedUrl: async path => ({ data: { signedUrl: `https://store.test/get/${path}?token=t` } }),
    list: async (prefix, { search }) => ({ data: [...files.keys()].filter(k => k.startsWith(`${prefix}/`) && k.slice(prefix.length + 1).startsWith(search)).map(k => ({ name: k.slice(prefix.length + 1) })) }),
    remove: async paths => { paths.forEach(p => files.delete(p)); return { data: [] }; },
  };
  const rows = [];
  // 아주 작은 표 흉내: select/eq/order/limit/maybeSingle, insert().select().single(), delete().eq()
  const table = () => {
    const filters = []; let op = "select", payload = null;
    const run = () => {
      const hit = rows.filter(r => filters.every(([k, v]) => r[k] === v));
      if (op === "insert") { const row = { ...payload, added_at: new Date().toISOString() }; rows.push(row); return [row]; }
      if (op === "delete") { hit.forEach(r => rows.splice(rows.indexOf(r), 1)); return []; }
      return hit;
    };
    const q = {
      select: () => q, order: () => q, limit: () => q,
      eq: (k, v) => { filters.push([k, v]); return q; },
      insert: row => { op = "insert"; payload = row; return q; },
      delete: () => { op = "delete"; return q; },
      maybeSingle: async () => ({ data: run()[0] ?? null }),
      single: async () => ({ data: run()[0] }),
      then: (ok, bad) => Promise.resolve({ data: run() }).then(ok, bad),
    };
    return q;
  };
  return { files, rows, from: table, storage: { from: () => bucket } };
}

test("sample store keeps Korean names in the manifest and ASCII object paths", async () => {
  const db = fakeDb();
  assert.equal(await listSamples(db).then(l => l.length), 0);
  const slot = await startUpload(db, { kind: "plan", name: "합성 세부계획안_v2.hwp", size: 16e6 }, { now: 1, random: () => 0.5 });
  assert.match(slot.url, /^https:\/\/store\.test\/upload\/plan\/[a-z0-9-]+\.hwp\?/);
  await assert.rejects(commitUpload(db, { id: slot.id, kind: "plan", name: "합성 세부계획안_v2.hwp", size: 16e6 }), /찾지 못했습니다/);
  db.files.set(slot.path, new Uint8Array([1]));
  const item = await commitUpload(db, { id: slot.id, kind: "plan", name: "합성 세부계획안_v2.hwp", size: 16e6 });
  assert.equal(item.name, "합성 세부계획안_v2.hwp");
  const list = await listSamples(db, "plan");
  assert.deepEqual(list.map(i => i.name), ["합성 세부계획안_v2.hwp"]);
  assert.ok(!("path" in list[0]), "경로는 내보내지 않는다");
  assert.equal((await listSamples(db, "rfp")).length, 0);
  assert.match((await sampleUrl(db, item.id)).url, /\/get\/plan\//);
  assert.deepEqual(await removeSample(db, item.id), { removed: true });
  assert.ok(!db.files.has(slot.path));
  assert.throws(() => cleanName("악성.exe"), /HWP·HWPX·PDF/);
  await assert.rejects(startUpload(db, { kind: "plan", name: "큰.hwp", size: 60e6 }), /50MB/);
  await assert.rejects(startUpload(db, { kind: "etc", name: "a.hwp", size: 10 }), /종류/);
});
