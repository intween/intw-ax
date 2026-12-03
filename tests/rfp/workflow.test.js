import test from 'node:test';
import assert from 'node:assert/strict';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { convertHwpInNode } from '../../tools/rhwp-node.mjs';
import { cleanHwpx } from '../../modules/rfp/hwpx-from-hwp.js';
import { readFile } from 'node:fs/promises';
import CFB from 'cfb';
import { readHwpxArchive } from '../../modules/rfp/hwpx.js';
import { buildPerson, renderCertificate } from '../../modules/rfp/certificate.js';
import { CERTIFICATE_MARKERS } from '../../modules/rfp/certificate-markers.js';
import { suggestedSelection } from '../../modules/rfp/form-suggestions.js';
import { extractText } from '../../modules/rfp/text.js';

test('rhwp converts HWP 5 to HWPX accepted by the same form pipeline', async () => {
  const cfb = CFB.utils.cfb_new();
  const header = Buffer.alloc(256);
  header.write('HWP Document File');
  header[35] = 5;
  CFB.utils.cfb_add(cfb, 'FileHeader', header);
  CFB.utils.cfb_add(cfb, 'DocInfo', Buffer.alloc(0));
  function record(tag, level, data) {
    const encoded = Buffer.alloc(4);
    encoded.writeUInt32LE(tag | level << 10 | data.length << 20);
    return Buffer.concat([encoded, data]);
  }
  CFB.utils.cfb_add(cfb, 'BodyText/Section0', Buffer.concat([
    record(66, 0, Buffer.alloc(22)),
    record(67, 1, Buffer.from('합성 서식 본문\r', 'utf16le')),
  ]));
  const result = convertHwpInNode(new Uint8Array(CFB.write(cfb, { type: 'buffer' })));
  assert.ok(readHwpxArchive(result.output).sections.length);
  assert.ok(!result.names.some(name => /^Scripts\//.test(name)), '스크립트 항목은 지운다');
  const text = await extractText('합성.hwpx', result.output);
  assert.match(text.text, /합성 서식 본문/);
  assert.throws(() => convertHwpInNode(new Uint8Array([1, 2, 3])), /HWP/);
});

test('cleanHwpx drops scripts and their manifest entries', () => {
  const raw = zipSync({
    mimetype: strToU8('application/hwp+zip'),
    'Contents/content.hpf': strToU8('<opf:manifest><opf:item id="s" href="Contents/section0.xml" media-type="x"/><opf:item id="js" href="Scripts/headerScripts" media-type="y"/></opf:manifest>'),
    'Contents/section0.xml': strToU8('<hs:sec/>'),
    'Scripts/headerScripts': strToU8('x'),
  });
  const out = cleanHwpx(raw, { unzipSync, zipSync, strFromU8, strToU8 });
  const files = unzipSync(out.output);
  assert.deepEqual(Object.keys(files)[0], 'mimetype');
  assert.equal(files['Scripts/headerScripts'], undefined);
  assert.doesNotMatch(strFromU8(files['Contents/content.hpf']), /Scripts/);
});

test('default blank template fills all six fields and leaves no synthetic markers', async () => {
  const bytes = await readFile(new URL('../../public/rfp/employment-template.hwpx', import.meta.url));
  const person = buildPerson({ name: '합성인', dept: '예시부서', title: '예시직위', joinDate: '2021-02-03' }, new Date('2026-12-03T01:00:00Z'));
  const output = renderCertificate(bytes, CERTIFICATE_MARKERS, person);
  assert.equal(output.replaced, 6);
  const result = await extractText(output.fileName, output.bytes);
  assert.match(result.text, /합 성 인/);
  assert.match(result.text, /검토용 초안/);
  assert.doesNotMatch(result.text, /\{\{/);
});

test('automated selection never exceeds identified blank rows and ignores unusable tables', () => {
  const tables = [{ kind: 'staff', availableRows: 1 }, { kind: 'staff', availableRows: 2 },
    { kind: 'performance', availableRows: 1 }, { kind: 'unknown', availableRows: 99 }];
  assert.deepEqual(suggestedSelection(tables, {
    people: [{ id: 's1' }, { id: 's1' }, { id: 's2' }, { id: 's3' }],
    matches: [{ id: 'p1' }, { id: 'p2' }],
  }), { staff: ['s1', 's2'], performance: ['p1'] });
});
