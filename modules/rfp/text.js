/** RFP 본문 텍스트 추출 — HWPX(ZIP/XML)와 PDF만. HWP 바이너리는 추출을 약속하지 않는다. */
import { readHwpxArchive } from './hwpx.js';
import { DOMParser } from '@xmldom/xmldom';

export const TEXT_LIMITS = Object.freeze({ pdfBytes: 25 * 1024 * 1024, pdfPages: 300, chars: 400_000 });

export function detectKind(name, bytes) {
  const n = String(name || '').toLowerCase();
  const head = bytes?.subarray ? bytes.subarray(0, 8) : [];
  const isPdf = head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46;
  const isZip = head[0] === 0x50 && head[1] === 0x4b;
  const isOle = head[0] === 0xd0 && head[1] === 0xcf && head[2] === 0x11 && head[3] === 0xe0;
  if (n.endsWith('.pdf')) return isPdf ? 'pdf' : 'invalid';
  if (n.endsWith('.hwpx')) return isZip ? 'hwpx' : 'invalid';
  if (n.endsWith('.hwp')) return isOle ? 'hwp' : 'invalid';
  return 'unsupported';
}

export function hwpxToText(input, { fileName = '문서.hwpx' } = {}) {
  const archive = readHwpxArchive(input, { fileName });
  const lines = [];
  for (const name of archive.sections) {
    const doc = new DOMParser().parseFromString(new TextDecoder().decode(archive.files.get(name)), 'application/xml');
    for (const p of Array.from(doc.getElementsByTagNameNS('*', 'p'))) {
      // 표 셀 안의 문단은 바깥 문단과 별도 줄로 취급하고 중복은 문단 자체 t만 모은다.
      const text = Array.from(p.getElementsByTagNameNS('*', 't')).map(t => t.textContent || '').join('').replace(/\s+/g, ' ').trim();
      if (text) lines.push(text);
    }
  }
  return dedupeAdjacent(lines).join('\n').slice(0, TEXT_LIMITS.chars);
}
// 중첩 문단이 부모 문단 텍스트를 반복할 수 있어 같은 줄이 연속되면 하나로 줄인다.
function dedupeAdjacent(lines) { return lines.filter((l, i) => l !== lines[i - 1]); }

export async function pdfToText(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (!bytes.length || bytes.length > TEXT_LIMITS.pdfBytes) throw new Error('PDF는 25MB 이하만 지원합니다.');
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false, useSystemFonts: false, disableFontFace: true, verbosity: 0 });
  let doc;
  try { doc = await task.promise; } catch { throw new Error('PDF를 열지 못했습니다. 암호화되었거나 손상된 파일일 수 있습니다.'); }
  try {
    if (doc.numPages > TEXT_LIMITS.pdfPages) throw new Error(`PDF는 ${TEXT_LIMITS.pdfPages}쪽 이하만 지원합니다.`);
    const lines = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      let line = '';
      for (const item of content.items) {
        line += item.str;
        if (item.hasEOL) { if (line.trim()) lines.push(line.trim()); line = ''; }
      }
      if (line.trim()) lines.push(line.trim());
    }
    const text = lines.join('\n').slice(0, TEXT_LIMITS.chars);
    if (!text.trim()) throw new Error('PDF에서 텍스트를 찾지 못했습니다. 스캔본이면 OCR이 필요하며 현재 지원하지 않습니다.');
    return text;
  } finally { await task.destroy(); }
}

/** 파일명·바이트로 알맞은 추출기를 고른다. */
export async function extractText(name, bytes) {
  const kind = detectKind(name, bytes);
  if (kind === 'hwpx') return { kind, text: hwpxToText(bytes, { fileName: name }) };
  if (kind === 'pdf') return { kind, text: await pdfToText(bytes) };
  if (kind === 'hwp') throw new Error('HWP 바이너리는 아직 직접 읽지 못합니다. 한컴에서 HWPX 또는 PDF로 저장한 뒤 올려 주세요.');
  if (kind === 'invalid') throw new Error('파일 내용이 확장자와 일치하지 않습니다.');
  throw new Error('HWPX, PDF만 지원합니다.');
}
