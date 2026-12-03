import { readFile, writeFile } from 'node:fs/promises';
import vm from 'node:vm';
import CFB from 'cfb';

const cfb = CFB.utils.cfb_new();
const header = Buffer.alloc(256);
header.write('HWP Document File');
header[35] = 5;
CFB.utils.cfb_add(cfb, 'FileHeader', header);
CFB.utils.cfb_add(cfb, 'DocInfo', Buffer.alloc(0));
function record(tag, level, data) {
  const h = Buffer.alloc(4);
  h.writeUInt32LE(tag | level << 10 | data.length << 20);
  return Buffer.concat([h, data]);
}
const paragraphs = ['재 직 증 명 서', '검토용 초안 · 회사 확인 및 날인 필요', '성명', '{{성명}}', '부서', '{{부서}}', '직위', '{{직위}}', '재직기간', '{{재직기간}}', '{{증명문구}}', '{{발급일}}', '주식회사 인트윈'];
const body = Buffer.concat(paragraphs.flatMap(text => [
  record(66, 0, Buffer.alloc(22)),
  record(67, 1, Buffer.from(text + '\r', 'utf16le')),
]));
CFB.utils.cfb_add(cfb, 'BodyText/Section0', body);
const bytes = new Uint8Array(CFB.write(cfb, { type: 'buffer' }));
const source = await readFile(new URL('../public/rfp/hwp-converter.worker.js', import.meta.url), 'utf8');
const result = await new Promise((resolve, reject) => {
  const context = vm.createContext({ TextDecoder, TextEncoder, Uint8Array, ArrayBuffer, DataView, setTimeout, clearTimeout, console });
  context.self = context;
  context.importScripts = function () {};
  context.postMessage = resolve;
  try {
    vm.runInContext(source, context);
    context.onmessage({ data: bytes.buffer });
  } catch (error) { reject(error); }
});
if (result.error) throw new Error(result.error);
if (!result.xml.some(xml => xml.includes('{{성명}}') && xml.includes('{{발급일}}'))) throw new Error('증명서 표식 검증 실패');
await writeFile(new URL('../public/rfp/employment-template.hwpx', import.meta.url), result.output);
