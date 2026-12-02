import test from 'node:test';
import assert from 'node:assert/strict';
import CFB from 'cfb';
import { deflateRawSync } from 'node:zlib';
import { extractText } from '../../modules/rfp/text.js';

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
