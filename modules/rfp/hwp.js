// HWP 5 본문 텍스트 추출(한컴 HWP 5 파일 구조 3.2.1–3.2.3, 4.3.2).
// Vercel 함수에서 별도 worker 파일을 띄우지 못해 같은 프로세스에서 읽는다. 압축 해제·텍스트 길이 한도로 큰 파일을 막는다.
import CFB from 'cfb';
import { inflateRawSync } from 'node:zlib';

const oleMagic = 'd0cf11e0a1b11ae1';
const maxBytes = 4 * 1024 * 1024;
const compactControls = new Set([0, 10, 13, 24, 25, 26, 27, 28, 29, 30, 31]);
const blockedFlags = (1 << 1) | (1 << 2) | (1 << 4) | (1 << 8) | (1 << 10);
const maxExpanded = 24 * 1024 * 1024;
const maxText = 400000;

function paragraph(buffer, remaining) {
  if (buffer.length % 2) throw new Error();
  const output = [];
  for (let offset = 0; offset < buffer.length && output.length < remaining;) {
    const code = buffer.readUInt16LE(offset);
    if (code >= 32) output.push(String.fromCharCode(code));
    else if (code === 9 || code === 30 || code === 31) output.push(' ');
    else if (code === 10) output.push('\n');
    else if (code === 24) output.push('-');
    offset += code >= 32 || compactControls.has(code) ? 2 : 16;
    if (offset > buffer.length) throw new Error();
  }
  return output.join('').trim();
}

function extract(data) {
  const book = CFB.read(Buffer.from(data), { type: 'buffer' });
  const header = CFB.find(book, '/FileHeader')?.content;
  if (!header || header.length < 40 || Buffer.from(header.subarray(0, 17)).toString('ascii') !== 'HWP Document File' || header[35] !== 5) {
    return { error: 'HWP 5 문서만 읽을 수 있습니다.' };
  }
  const flags = Buffer.from(header).readUInt32LE(36);
  if (flags & blockedFlags) return { error: '암호 또는 문서 보호가 적용된 HWP는 읽을 수 없습니다.' };
  const sections = book.FullPaths.flatMap((path, index) => {
    const match = /^[^/]+\/BodyText\/Section(\d+)$/i.exec(path);
    return match ? [{ number: Number(match[1]), item: book.FileIndex[index] }] : [];
  }).sort((a, b) => a.number - b.number);
  if (!sections.length || sections.length > 300) return { error: 'HWP 문서의 본문 구역을 확인해 주세요.' };
  const lines = [];
  let length = 0;
  let expanded = 0;
  for (const { item } of sections) {
    if (item.type !== 2 || !item.content || expanded >= maxExpanded) throw new Error();
    const buffer = (flags & 1) ? inflateRawSync(item.content, { maxOutputLength: maxExpanded - expanded }) : Buffer.from(item.content);
    expanded += buffer.length;
    if (expanded > maxExpanded) throw new Error();
    for (let offset = 0; offset < buffer.length;) {
      const record = buffer.readUInt32LE(offset);
      offset += 4;
      let size = record >>> 20;
      if (size === 4095) {
        size = buffer.readUInt32LE(offset);
        offset += 4;
      }
      const end = offset + size;
      if (end > buffer.length) throw new Error();
      if ((record & 0x3ff) === 0x43 && length < maxText) {
        const text = paragraph(buffer.subarray(offset, end), maxText - length);
        if (text) {
          lines.push(text);
          length += text.length + 1;
        }
      }
      offset = end;
    }
    if (length >= maxText) break;
  }
  if (!lines.length) return { error: 'HWP에서 본문 텍스트를 찾지 못했습니다.' };
  return { text: lines.join('\n') };
}


export function hwpToText(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input ?? []);
  if (bytes.length < 512 || bytes.length > maxBytes || Buffer.from(bytes.subarray(0, 8)).toString('hex') !== oleMagic) {
    throw new Error('4MB 이하의 유효한 HWP 5 파일을 선택해 주세요.');
  }
  let result;
  try { result = extract(bytes); } catch { throw new Error('HWP 본문을 읽을 수 없습니다. 파일 형식과 크기를 확인해 주세요.'); }
  if (result.error) throw new Error(result.error);
  return result.text;
}
