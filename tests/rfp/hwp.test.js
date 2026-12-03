import test from 'node:test';
import assert from 'node:assert/strict';
import CFB from 'cfb';
import { deflateRawSync } from 'node:zlib';
import { extractText } from '../../modules/rfp/text.js';
import { hwpToText } from "../../modules/rfp/hwp.js";
import { createHandler } from "../../modules/rfp/handler.js";

function fixture({ compressed = true, protectedFile = false } = {}) {
  const cfb = CFB.utils.cfb_new();
  const header = Buffer.alloc(256);
  header.write('HWP Document File');
  header[35] = 5;
  header.writeUInt32LE((compressed ? 1 : 0) | (protectedFile ? 2 : 0), 36);
  CFB.utils.cfb_add(cfb, 'FileHeader', header);

  for (const [index, text] of ['합성 첫 문단', '합성 둘째 문단'].entries()) {
    const control = Buffer.alloc(16);
    control.writeUInt16LE(2);
    control.write('SC02', 2);
    const payload = Buffer.concat([control, Buffer.from(text + '\r', 'utf16le')]);
    const record = Buffer.alloc(4);
    record.writeUInt32LE(0x43 | (payload.length << 20));
    const section = Buffer.concat([record, payload]);
    CFB.utils.cfb_add(cfb, `BodyText/Section${index}`, compressed ? deflateRawSync(section) : section);
  }
  return CFB.write(cfb, { type: 'buffer' });
}

test('extracts Korean text from synthetic compressed and uncompressed HWP 5', async () => {
  for (const compressed of [true, false]) {
    const result = await extractText('합성.hwp', fixture({ compressed }));
    assert.deepEqual(result, { kind: 'hwp', text: '합성 첫 문단\n합성 둘째 문단' });
  }
});

test('rejects protected HWP 5', async () => {
  await assert.rejects(extractText('합성.hwp', fixture({ protectedFile: true })), /문서 보호/);
});

/** 합성 HWP 5: FileHeader + BodyText/Section0(문단 텍스트 레코드 0x43). */
function syntheticHwp(lines, { compressed = false, flags = 0 } = {}) {
  const header = Buffer.alloc(256);
  header.write('HWP Document File', 0, 'ascii');
  header[35] = 5;
  header.writeUInt32LE(flags | (compressed ? 1 : 0), 36);
  const records = lines.map((line) => {
    const text = Buffer.from(line, 'utf16le');
    const head = Buffer.alloc(4);
    head.writeUInt32LE((0x43 | (text.length << 20)) >>> 0, 0);
    return Buffer.concat([head, text]);
  });
  const section = Buffer.concat(records);
  const book = CFB.utils.cfb_new();
  CFB.utils.cfb_add(book, '/FileHeader', header);
  CFB.utils.cfb_add(book, '/BodyText/Section0', compressed ? deflateRawSync(section) : section);
  return new Uint8Array(CFB.write(book, { type: 'buffer' }));
}

test('HWP 5 본문을 같은 프로세스에서 읽는다(압축·비압축)', () => {
  assert.equal(hwpToText(syntheticHwp(['합성 제안요청서', '과업 범위'])), '합성 제안요청서\n과업 범위');
  assert.equal(hwpToText(syntheticHwp(['압축 본문'], { compressed: true })), '압축 본문');
  assert.throws(() => hwpToText(syntheticHwp(['보호'], { flags: 1 << 1 })), /암호 또는 문서 보호/);
  const broken = new Uint8Array(1024); [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1].forEach((v, i) => { broken[i] = v; });
  assert.throws(() => hwpToText(broken), /HWP 본문을 읽을 수 없습니다/);
  assert.throws(() => hwpToText(new Uint8Array(10)), /4MB 이하의 유효한 HWP 5/);
});

test('추출·비교 API: HWP 성공, 지원하지 않는 파일과 깨진 HWP는 500이 아니라 안내 문구', async () => {
  const handle = createHandler(async () => ({ role: 'member' }), async () => ({}), () => true);
  const post = (action, files) => {
    const form = new FormData();
    for (const [key, bytes, name] of files) form.set(key, new Blob([bytes]), name);
    return handle(new Request(`http://x/api/rfp/${action}`, { method: 'POST', body: form }), { params: Promise.resolve({ action }) });
  };
  const ok = await post('text', [['file', syntheticHwp(['합성 본문']), '합성.hwp']]);
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).text, '합성 본문');
  const txt = await post('text', [['file', new TextEncoder().encode('hello'), 'a.txt']]);
  assert.equal(txt.status, 422);
  assert.match((await txt.json()).error.message, /HWP 5, HWPX, PDF/);
  const broken = new Uint8Array(1024); [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1].forEach((v, i) => { broken[i] = v; });
  assert.equal((await post('text', [['file', broken, 'x.hwp']])).status, 422);
  const cmp = await post('compare', [['before', syntheticHwp(['1. 과업 범위', '2. 기간 3개월']), '기존.hwp'], ['after', syntheticHwp(['1. 과업 범위', '2. 기간 4개월']), '개정.hwp']]);
  assert.equal(cmp.status, 200);
  const result = await cmp.json();
  assert.deepEqual([result.added, result.removed], [1, 1]);
});
