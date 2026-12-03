// 합성 입력만 사용한다. 실제 양식·인물·주소·직인 없음. 아래 "가상" 값은 모두 지어낸 문자열이다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { strFromU8, unzipSync } from 'fflate';
import { archive, table } from './fixtures.js';
import { readHwpxArchive } from '../../modules/rfp/hwpx.js';
import { buildPerson, buildRrn, guessMapping, listRuns, renderCertificate } from '../../modules/rfp/certificate.js';
import { pdfToText } from '../../modules/rfp/text.js';
import { certificatePdf, certificateView } from '../../modules/certificates/pdf.js';
import { createCertificateHandler } from '../../modules/certificates/handler.js';
import { BUCKET } from '../../modules/certificates/store.js';

const SAMPLE = { name: '가 상 인', rrn: '000101-1******', address: '가상시 가상구 가상로 1', dept: '가상부', title: '가상직', period: '2000년 1월 1일 ~ 2000년 현재',
  sentence: '상기인은 2000년 1월 1일 당사에 입사하여 현재 재직중에 있음을 증명합니다.', issued: '2000년 01월 01일', watermark: '가상서식포탈' };
// 실제 양식처럼 라벨 칸 + 값 칸의 표 구조.
const structured = () => archive([table([
  [{ text: '재 직 증 명 서', colSpan: 4 }],
  ['성 명', SAMPLE.name, '주민등록번호', SAMPLE.rrn],
  ['주 소', { text: SAMPLE.address, colSpan: 3 }],
  ['부 서', SAMPLE.dept, '직 위', SAMPLE.title],
  ['재직기간', { text: SAMPLE.period, colSpan: 3 }],
  [{ text: SAMPLE.sentence, colSpan: 4 }],
  [{ text: SAMPLE.issued, colSpan: 4 }],
  [{ text: SAMPLE.watermark, colSpan: 4 }],
])], { 'Preview/PrvText.txt': new TextEncoder().encode(`${SAMPLE.name} ${SAMPLE.rrn} ${SAMPLE.watermark}`), 'Preview/PrvImage.png': new TextEncoder().encode(`샘플 썸네일 ${SAMPLE.name}`) });
const now = new Date('2026-12-03T00:00:00Z');
const person = buildPerson({ name: '합성 하나', dept: '합성기획', title: '매니저', address: '합성시 합성로 3', joinDate: '2024-03-04', birthDate: '1995-05-06', gender: '여', purpose: '합성 제출용' }, now);

test('구조화된 양식: 지정한 문구만 바뀌고 라벨·워터마크·미리보기가 처리된다', () => {
  const tpl = structured();
  const runs = listRuns(tpl, { fileName: '양식.hwpx' });
  assert.ok(runs.some(r => r.text === '성 명') && runs.some(r => r.text === SAMPLE.name));
  const guess = guessMapping(runs);
  assert.equal(guess.name, SAMPLE.name); assert.equal(guess.rrn, SAMPLE.rrn); assert.equal(guess.watermark, SAMPLE.watermark);
  assert.equal(guess.sentence, SAMPLE.sentence); assert.equal(guess.period, SAMPLE.period); assert.equal(guess.issued, SAMPLE.issued); assert.equal(guess.address, SAMPLE.address);
  const out = renderCertificate(tpl, { ...guess, dept: SAMPLE.dept, title: SAMPLE.title }, person, { fileName: '양식.hwpx' });
  const files = readHwpxArchive(out.bytes, { fileName: 'x.hwpx' }).files, xml = strFromU8(files.get('Contents/section0.xml'));
  for (const v of ['합 성 하 나', '950506-2******', '합성시 합성로 3', '합성기획', '매니저', '2024년 3월 4일 ~ 2026년 현재', '2026년 12월 03일']) assert.ok(xml.includes(v), v);
  for (const label of ['성 명', '주민등록번호', '재직기간', '재 직 증 명 서']) assert.ok(xml.includes(`<hp:t>${label}</hp:t>`), `라벨 유지: ${label}`);
  assert.equal(xml.includes('가상'), false, '샘플 값이 남지 않는다');
  const prv = strFromU8(files.get('Preview/PrvText.txt')); assert.ok(prv.includes('합 성 하 나')); assert.equal(prv.includes('가상'), false);
  const img = files.get('Preview/PrvImage.png'); assert.deepEqual([...img.slice(0, 4)], [0x89, 0x50, 0x4e, 0x47], '샘플 썸네일은 빈 PNG로 바뀐다'); assert.equal(strFromU8(img).includes('썸네일'), false);
  assert.equal(out.fileName, '재직증명서_합성하나_20261203.hwpx'); assert.deepEqual(out.warnings, []);
});

test('연결하지 않은 주민번호 형태 문구가 남으면 경고한다', () => {
  const out = renderCertificate(structured(), { name: SAMPLE.name }, person, { fileName: '양식.hwpx' });
  assert.ok(out.warnings.some(w => /주민등록번호 형태/.test(w)));
});

test('주민번호 마스킹: 뒷자리는 만들지 않는다, 경력증명서 기간·발급일', () => {
  const w = [];
  for (const [birth, g] of [['1990-01-02', '남'], ['1990-01-02', '여'], ['2003-04-05', '남'], ['2003-04-05', '여'], ['1990-01-02', '']]) {
    const r = buildRrn(birth, g, w); assert.match(r, /^\d{6}-[1-4*]\*{6}$/);
  }
  assert.equal(person.rrn, '950506-2******');
  const career = buildPerson({ name: '합성 둘', joinDate: '2020-01-02', leaveDate: '2024-12-31', birthDate: '1990-01-02', gender: '남' }, now, { kind: 'career', issuedOn: '2026-01-05' });
  assert.equal(career.period, '2020년 1월 2일 ~ 2024년 12월 31일'); assert.equal(career.issuedText, '2026년 01월 05일');
  assert.equal(buildPerson({ name: '합성 셋', joinDate: '2020-01-02' }, now, { kind: 'career' }).period, '2020년 1월 2일 ~ 현재');
  assert.equal(buildPerson({ name: '합성 넷', joinDate: '2020-01-02' }, now).rrn, '');
  assert.throws(() => buildPerson({ name: '합성', joinDate: '2020-01-02' }, now, { issuedOn: 'zzz' }), /발급일/);
});

test('PDF: 유효한 PDF이고 한글 본문이 들어간다(재직·경력)', async () => {
  const company = { name: '합성 주식회사', ceo: '합성대표' };
  const emp = await certificatePdf(person, { company });
  assert.equal(strFromU8(emp.subarray(0, 5)), '%PDF-');
  const text = (await pdfToText(emp)).replace(/\s+/g, '');
  for (const v of ['재직증명서', '합성하나', '950506-2******', '합성시합성로3', '합성제출용', '2024년3월4일', '합성주식회사', '대표이사합성대표']) assert.ok(text.includes(v), v);
  const car = buildPerson({ name: '합성 둘', dept: '합성기획', title: '매니저', joinDate: '2020-01-02', leaveDate: '2024-12-31', duty: '합성 담당업무' }, now, { kind: 'career' });
  const ct = (await pdfToText(await certificatePdf(car, {}))).replace(/\s+/g, '');
  for (const v of ['경력증명서', '근무기간', '합성담당업무', '2024년12월31일', '주식회사인트윈']) assert.ok(ct.includes(v), v);
  assert.equal(certificateView(car).rows.length, 6);
  // 1x1 PNG 직인
  const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), c => c.charCodeAt(0));
  assert.equal(strFromU8((await certificatePdf(person, { seal: { bytes: png, type: 'png' } })).subarray(0, 5)), '%PDF-');
});

/* ───── API 핸들러: 권한·출처·발급 ───── */
function fakeDb({ roster = [], files = new Map(), priv = [], upserts = null } = {}) {
  const log = [], activity = [];
  return { log, activity, files,
    storage: { from(bucket) { assert.equal(bucket, BUCKET); return {
      async download(path) { return files.has(path) ? { data: new Blob([files.get(path)]), error: null } : { data: null, error: { message: 'Object not found', statusCode: '404' } }; },
      async upload(path, bytes) { files.set(path, bytes); return { error: null }; },
      async remove(paths) { paths.forEach(p => files.delete(p)); return { error: null }; },
      async list(prefix) { return { data: [...files.keys()].filter(k => (prefix ? k.startsWith(prefix + '/') : !k.includes('/'))).map(k => ({ name: k.split('/').pop(), updated_at: '2026-12-03T00:00:00Z' })), error: null }; },
    }; } },
    from(table) {
      if (table === 'p2_certificate_log') return { insert: async row => { log.push(row); return { error: null }; } };
      if (table === 'p2_activity_log') return { insert: async row => { activity.push(row); return { error: null }; } };
      if (table === 'p2_people_private' && upserts) return { upsert: async row => { upserts.push(row); return { error: null }; } };
      let rows = table === 'p2_people_private' ? priv : roster, after = null;
      const q = { select: () => q, order: () => q, limit: () => q, gt: (_, v) => { after = v; return q; }, in: (_, ids) => { rows = rows.filter(r => ids.includes(r.employee_id)); return q; },
        then: (ok, bad) => Promise.resolve({ data: after ? rows.filter(r => r.employee_id > after) : rows, error: null }).then(ok, bad) };
      return q;
    } };
}
const people = [
  { employee_id: 'S1', name: '합성 하나', email: 'a@example.test', department: '합성기획', position: '매니저', work_type: '상근', employment_status: '재직', hired_on: '2024-03-04', left_on: null },
  { employee_id: 'S2', name: '합성 둘', email: 'b@example.test', department: '합성운영', position: '대리', work_type: '상근', employment_status: '재직', hired_on: '2023-01-02', left_on: null },
  { employee_id: 'S3', name: '합성 셋', email: null, department: '합성운영', position: '사원', work_type: '상근', employment_status: '퇴사', hired_on: '2020-01-02', left_on: '2022-02-03' },
  { employee_id: 'S4', name: '합성 넷', email: null, department: '', position: '', work_type: '상근', employment_status: '재직', hired_on: null, left_on: null },
];
const call = (session, action, { method = 'POST', body, form, origin = true } = {}) => {
  const handle = createCertificateHandler(async () => session, () => origin, { now: () => now });
  const init = { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : form };
  return handle(new Request('http://x/api/certificates/' + action, method === 'GET' ? { method } : init), { params: Promise.resolve({ action: action.split('?')[0] }) });
};
const gen = (kind, ids, extra = {}) => ({ kind, format: 'pdf', purpose: '합성', people: ids.map(id => ({ id })), ...extra });

test('권한: 비로그인·pending·member 거부, 양식 관리는 Owner만, HWPX는 Owner만', async () => {
  const db = fakeDb({ roster: people });
  assert.equal((await call({ role: 'unavailable' }, 'people', { method: 'GET' })).status, 503);
  assert.equal((await call({ role: 'signed_out' }, 'people', { method: 'GET' })).status, 401);
  for (const role of ['pending', 'member', 'editor']) {
    for (const [a, m] of [['people', 'GET'], ['generate', 'POST'], ['settings', 'GET'], ['history', 'GET']]) assert.equal((await call({ role, db }, a, { method: m, body: m === 'POST' ? gen('employment', ['S1']) : undefined })).status, 403, `${role} ${a}`);
  }
  const editor = { role: 'editor_all', db, email: 'e@example.test' };
  assert.equal((await call(editor, 'people', { method: 'GET' })).status, 200);
  assert.equal((await call(editor, 'settings', { method: 'GET' })).status, 403);
  assert.equal((await call(editor, 'history', { method: 'GET' })).status, 403);
  assert.equal((await call(editor, 'generate', { body: gen('employment', ['S1'], { format: 'hwpx' }) })).status, 403);
  assert.equal((await call(editor, 'generate', { body: gen('employment', ['S1']), origin: false })).status, 403);
  assert.equal((await call(editor, 'nope', { method: 'GET' })).status, 404);
  assert.equal((await call(editor, 'generate', { method: 'GET' })).status, 405);
});

test('발급: 비공개 명부의 생년월일·성별·주소를 쓰고, 직접 입력값이 우선한다', async () => {
  const priv = [{ employee_id: 'S1', birth_date: '1995-05-06', gender: '여', address: '합성시 합성로 3' }];
  const editor = { role: 'editor_all', db: fakeDb({ roster: people, priv }), email: 'e@example.test' };
  const filled = await call(editor, 'generate', { body: gen('employment', ['S1']) });
  assert.equal(filled.status, 200);
  assert.deepEqual(JSON.parse(decodeURIComponent(filled.headers.get('X-Certificate-Warnings'))), []);
  const missing = await call({ ...editor, db: fakeDb({ roster: people }) }, 'generate', { body: gen('employment', ['S1']) });
  const warn = JSON.parse(decodeURIComponent(missing.headers.get('X-Certificate-Warnings')));
  assert.ok(warn.some(w => /주소가 비어/.test(w)) && warn.some(w => /생년월일이 없어/.test(w)));
  const { generate } = await import('../../modules/certificates/service.js');
  const input = { kind: 'employment', format: 'pdf', purpose: '합성', issuedOn: '2026-12-03', people: [{ id: 'S1', address: '직접 입력 주소' }] };
  const seen = [];
  const roster = new Map([[people[0].employee_id, people[0]]]);
  await generate({ db: fakeDb({ roster: people }), role: 'editor_all', input, roster, priv: new Map([['S1', priv[0]]]), now }).then(r => seen.push(...r.warnings));
  assert.deepEqual(seen, []);
});

test('발급: 단일 PDF, 여러 명 ZIP, 퇴사자 재직증명서·입사일 없음 거부, 이력에 개인 값 없음', async () => {
  const db = fakeDb({ roster: people }), editor = { role: 'editor_all', db, email: 'e@example.test' };
  const one = await call(editor, 'generate', { body: { ...gen('employment', ['S1']), people: [{ id: 'S1', birthDate: '1995-05-06', gender: '여', address: '합성시 합성로 3' }] } });
  assert.equal(one.status, 200); assert.equal(one.headers.get('Content-Type'), 'application/pdf');
  assert.match(decodeURIComponent(/filename\*=UTF-8''(.+)/.exec(one.headers.get('Content-Disposition'))[1]), /^재직증명서_합성하나_20261203\.pdf$/);
  assert.equal(strFromU8(new Uint8Array(await one.arrayBuffer()).subarray(0, 5)), '%PDF-');
  assert.deepEqual(db.log[0], { issued_by: 'e@example.test', kind: 'employment', format: 'pdf', people_count: 1, purpose: '합성' });
  assert.equal(JSON.stringify(db.log).includes('합성 하나'), false);
  const zip = await call(editor, 'generate', { body: gen('career', ['S2', 'S3']) });
  assert.equal(zip.headers.get('Content-Type'), 'application/zip');
  const names = Object.keys(unzipSync(new Uint8Array(await zip.arrayBuffer())));
  assert.ok(names.includes('발급_확인사항.txt') && names.filter(n => n.endsWith('.pdf')).length === 2);
  assert.ok(JSON.parse(decodeURIComponent(zip.headers.get('X-Certificate-Warnings'))).some(w => /주소가 비어/.test(w)));
  const bad = await call(editor, 'generate', { body: gen('employment', ['S3', 'S4']) });
  assert.equal(bad.status, 422); const msg = (await bad.json()).error;
  assert.match(msg, /합성 셋: 퇴사자는 재직증명서/); assert.match(msg, /합성 넷: 입사일이 없습니다/);
  assert.equal((await call(editor, 'generate', { body: gen('employment', ['S4']).people && { ...gen('employment', ['S4']), people: [{ id: 'S4', joinDate: '2022-02-02' }] } })).status, 200);
  assert.equal((await call(editor, 'generate', { body: gen('employment', ['ZZ']) })).status, 403);
  assert.equal((await call(editor, 'generate', { body: { ...gen('employment', ['S1']), issuedOn: 'x' } })).status, 400);
  assert.equal((await call(editor, 'generate', { body: { kind: 'x', people: [] } })).status, 400);
});

test('Owner: 양식 업로드·연결 저장 → HWPX 발급, 직인·회사 정보, 잘못된 입력 거부', async () => {
  const db = fakeDb({ roster: people }), owner = { role: 'owner', db, email: 'o@example.test' };
  const upload = (name, bytes, op = 'template', kind = 'employment') => { const f = new FormData(); f.set('op', op); f.set('kind', kind); f.set('file', new File([bytes], name)); return call(owner, 'settings', { form: f }); };
  assert.equal((await upload('a.txt', new Uint8Array([1, 2, 3]))).status, 400);
  assert.equal((await upload('a.hwpx', new Uint8Array([1, 2, 3]))).status, 422);
  const noTpl = await call(owner, 'generate', { body: gen('employment', ['S1'], { format: 'hwpx' }) });
  assert.equal(noTpl.status, 400); assert.match((await noTpl.json()).error, /양식이 아직 등록되지/);
  const up = await upload('real-form.hwpx', structured()); assert.equal(up.status, 200);
  const { runs, guess } = await up.json(); assert.ok(runs.length && guess.name);
  assert.ok(db.files.has('employment/template.hwpx'));
  const save = (mapping, kind = 'employment') => { const f = new FormData(); f.set('op', 'mapping'); f.set('kind', kind); f.set('mapping', JSON.stringify(mapping)); return call(owner, 'settings', { form: f }); };
  assert.equal((await save({})).status, 400); assert.equal((await save({ name: '없는 문구' })).status, 422);
  assert.equal((await save({ name: SAMPLE.name, rrn: SAMPLE.name })).status, 400); assert.equal((await save({ bogus: SAMPLE.name })).status, 400);
  assert.equal((await save({ ...guess, dept: SAMPLE.dept, title: SAMPLE.title })).status, 200);
  const hw = await call(owner, 'generate', { body: { ...gen('employment', ['S1']), format: 'hwpx', people: [{ id: 'S1', birthDate: '1995-05-06', gender: '여' }] } });
  assert.equal(hw.status, 200); assert.equal(hw.headers.get('Content-Type'), 'application/hwp+zip');
  const xml = strFromU8(readHwpxArchive(new Uint8Array(await hw.arrayBuffer()), { fileName: 'x.hwpx' }).files.get('Contents/section0.xml'));
  assert.ok(xml.includes('합 성 하 나') && xml.includes('950506-2******') && !xml.includes('가상'));
  const both = await call(owner, 'generate', { body: { ...gen('employment', ['S1']), format: 'both' } });
  assert.equal(both.headers.get('Content-Type'), 'application/zip');
  // 회사 정보 + 직인
  const f = new FormData(); f.set('op', 'company'); f.set('company', JSON.stringify({ name: '합성 주식회사', ceo: '합성대표', address: '' }));
  assert.equal((await call(owner, 'settings', { form: f })).status, 200);
  assert.equal((await upload('seal.png', new Uint8Array([1, 2, 3, 4]), 'seal', 'employment')).status, 400);
  const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), c => c.charCodeAt(0));
  const sealRes = await upload('seal.png', png, 'seal'); assert.equal(sealRes.status, 200); assert.equal((await sealRes.json()).seal, true);
  const summary = await (await call(owner, 'settings', { method: 'GET' })).json();
  assert.equal(summary.company.ceo, '합성대표'); assert.equal(summary.kinds.find(k => k.kind === 'employment').present, true);
  assert.equal((await (await call(owner, 'settings', { form: Object.assign(new FormData(), {}) })).status), 400);
});

test('비공개 기본값·개인 이메일: 화면 기본값으로 읽고, Owner만 개인 이메일을 저장한다', async () => {
  const priv = [{ employee_id: 'S1', birth_date: '1995-05-06', gender: '여', address: '합성시 합성로 3', personal_email: 'one@example.test' }];
  const editor = { role: 'editor_all', db: fakeDb({ roster: people, priv }), email: 'e@example.test' };
  const got = await call(editor, 'private?ids=S1,S2', { method: 'GET' });
  assert.equal(got.status, 200);
  assert.deepEqual((await got.json()).people, { S1: { birthDate: '1995-05-06', gender: '여', address: '합성시 합성로 3', personalEmail: 'one@example.test' } });
  assert.equal((await call(editor, 'private?ids=', { method: 'GET' })).status, 400);
  for (const role of ['pending', 'member', 'editor']) assert.equal((await call({ role, db: editor.db }, 'private?ids=S1', { method: 'GET' })).status, 403);
  assert.equal((await call(editor, 'contact', { body: { id: 'S1', email: 'x@example.test' } })).status, 403, 'Owner만 저장');
  const upserts = [], db = fakeDb({ roster: people, upserts }), owner = { role: 'owner', db, email: 'o@example.test' };
  assert.equal((await call(owner, 'contact', { body: { id: 'S2', email: ' Two@Example.test ' } })).status, 200);
  assert.equal(upserts[0].employee_id, 'S2'); assert.equal(upserts[0].personal_email, 'two@example.test');
  assert.ok(db.activity.length === 1 && !JSON.stringify(db.activity).includes('example.test'), '활동 기록에 이메일 값 없음');
  assert.equal((await call(owner, 'contact', { body: { id: 'S2', email: 'not-mail' } })).status, 400);
  assert.equal((await call(owner, 'contact', { body: { id: 'NOPE', email: 'a@b.cd' } })).status, 403);
});
