import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cleanWorkName, commitWork, listWorks, removeWork, startWork, workUrl } from "../../modules/works/store.js";

const ME = "11111111-2222-3333-4444-555555555555";
const OTHER = "99999999-2222-3333-4444-555555555555";

// 작업함 흉내: 버킷(파일)과 표(행). 표는 select/eq/in/order/limit/maybeSingle, insert().select().single(), delete().eq().
function fakeDb({ email = "me@example.test", people = [] } = {}) {
  const files = new Map();
  const bucket = {
    createSignedUploadUrl: async path => ({ data: { signedUrl: `https://store.test/upload/${path}?token=t` } }),
    createSignedUrl: async path => ({ data: { signedUrl: `https://store.test/get/${path}?token=t` } }),
    list: async (prefix, { search }) => ({ data: [...files.keys()].filter(k => k.startsWith(`${prefix}/`) && k.slice(prefix.length + 1).startsWith(search)).map(k => ({ name: k.slice(prefix.length + 1) })) }),
    remove: async paths => { paths.forEach(p => files.delete(p)); return { data: [] }; },
  };
  const tables = { p2_works: [], p2_people: people };
  let clock = 0;
  const from = name => {
    const rows = tables[name]; const filters = []; let op = "select", payload = null;
    const run = () => {
      const hit = rows.filter(r => filters.every(f => f(r)));
      if (op === "insert") { const row = { user_id: ME, user_email: email, ...payload, created_at: new Date(Date.UTC(2026, 11, 3, 0, ++clock)).toISOString() }; rows.push(row); return [row]; }
      if (op === "delete") { hit.forEach(r => rows.splice(rows.indexOf(r), 1)); return []; }
      return [...hit].reverse();
    };
    const q = {
      select: () => q, order: () => q, limit: () => q,
      eq: (k, v) => { filters.push(r => r[k] === v); return q; },
      in: (k, v) => { filters.push(r => v.includes(r[k])); return q; },
      insert: row => { op = "insert"; payload = row; return q; },
      delete: () => { op = "delete"; return q; },
      maybeSingle: async () => ({ data: run()[0] ?? null }),
      single: async () => ({ data: run()[0] }),
      then: (ok, bad) => Promise.resolve({ data: run() }).then(ok, bad),
    };
    return q;
  };
  return { files, tables, from, storage: { from: () => bucket } };
}

async function store(db, kind, name, note) {
  const slot = await startWork(db, { userId: ME, kind, name, size: 1000 });
  db.files.set(slot.url.match(/upload\/([^?]+)/)[1], new Uint8Array([1]));
  return commitWork(db, { userId: ME, id: slot.id, kind, name, size: 1000, note });
}

test("work store saves into the user's own folder and lists newest first with creator", async () => {
  const db = fakeDb({ people: [{ name: "합성 사용자", email: "me@example.test" }] });
  const slot = await startWork(db, { userId: ME, kind: "plan", name: "세부계획안_합성.hwpx", size: 2e6 }, { now: 5, random: () => 0.5 });
  assert.match(slot.url, new RegExp(`/upload/${ME}/[a-z0-9-]+\\.hwpx\\?`), "본인 폴더에만 올린다");
  await assert.rejects(commitWork(db, { userId: ME, id: slot.id, kind: "plan", name: "세부계획안_합성.hwpx", size: 2e6 }), /찾지 못했습니다/);
  const rfp = await store(db, "rfp", "제안요청서_합성.hwpx", "서식 채우기에서 연 문서");
  const plan = await store(db, "plan", "세부계획안_합성.hwpx", "제안요청서로 새로 쓰기 · 주제 합성");
  const list = await listWorks(db, { userId: ME });
  assert.deepEqual(list.map(i => i.id), [plan.id, rfp.id]);
  assert.equal(list[0].by, "합성 사용자");
  assert.equal(list[0].mine, true);
  assert.ok(!("path" in list[0]), "경로는 내보내지 않는다");
  assert.deepEqual((await listWorks(db, { userId: ME, kind: "rfp,form" })).map(i => i.kind), ["rfp"]);
  assert.match((await workUrl(db, plan.id)).url, new RegExp(`/get/${ME}/`));
});

test("re-opening the same RFP keeps one copy, but every plan result is kept", async () => {
  const db = fakeDb();
  await store(db, "rfp", "제안요청서_합성.hwpx");
  await store(db, "rfp", "제안요청서_합성.hwpx");
  await store(db, "plan", "세부계획안.hwpx");
  await store(db, "plan", "세부계획안.hwpx");
  const list = await listWorks(db, { userId: ME });
  assert.equal(list.filter(i => i.kind === "rfp").length, 1);
  assert.equal(list.filter(i => i.kind === "plan").length, 2);
  assert.equal(db.files.size, 3, "바뀐 제안요청서의 예전 파일은 지운다");
});

test("work store refuses bad input and removes both row and file", async () => {
  const db = fakeDb();
  assert.throws(() => cleanWorkName("악성.exe"), /HWP·HWPX·PDF/);
  await assert.rejects(startWork(db, { userId: ME, kind: "plan", name: "큰.hwpx", size: 60e6 }), /50MB/);
  await assert.rejects(startWork(db, { userId: ME, kind: "etc", name: "a.hwpx", size: 10 }), /종류/);
  await assert.rejects(startWork(db, { userId: "../x", kind: "plan", name: "a.hwpx", size: 10 }), /로그인/);
  const item = await store(db, "form", "채운 서식.hwpx", "x".repeat(500));
  assert.equal(db.tables.p2_works[0].note.length, 300);
  assert.deepEqual(await removeWork(db, item.id), { removed: true });
  assert.equal(db.files.size, 0);
  assert.deepEqual(await removeWork(db, "../etc"), { removed: false });
  assert.notEqual(OTHER, ME);
});

test("p2_works migration keeps files private per user (RLS)", () => {
  const sql = readFileSync(new URL("../../supabase/migrations/20261203105359_p2_works.sql", import.meta.url), "utf8");
  assert.match(sql, /'p2-works', false/);
  assert.match(sql, /foldername\(name\)\)\[1\] = \(select auth\.uid\(\)\)::text/);
  assert.match(sql, /user_id = \(select auth\.uid\(\)\) or \(select p2_private\.access_level\(\)\) = 'owner'/);
  assert.match(sql, /enable row level security/);
});
