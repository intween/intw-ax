/** 버전 비교 PDF — pdf-lib + 번들 Noto Sans KR. 서버에서 외부 호출 없이 생성한다. */
import { PDFDocument, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

let fontBytes;
async function loadFont() {
  if (fontBytes) return fontBytes;
  // import.meta.url은 번들 후 의미가 없어 cwd 기준 고정 경로를 쓴다(Next가 이 패턴으로 파일을 추적한다).
  fontBytes = await readFile(path.join(process.cwd(), 'node_modules', '@fontsource', 'noto-sans-kr', 'files', 'noto-sans-kr-korean-400-normal.woff'));
  return fontBytes;
}
const clean = v => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ');
function wrap(font, text, size, width) {
  const lines = []; let line = '';
  for (const ch of clean(text)) {
    let w; try { w = font.widthOfTextAtSize(line + ch, size); } catch { continue; }
    if (w > width && line) { lines.push(line); line = ch; } else line += ch;
  }
  if (line) lines.push(line); return lines;
}
export async function comparisonPdf(report) {
  const pdf = await PDFDocument.create(); pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(await loadFont(), { subset: true });
  const W = 595, H = 842, M = 48; let page, y;
  const add = () => { page = pdf.addPage([W, H]); y = H - M; };
  const text = (t, size = 10.5, color = rgb(.14, .2, .28), indent = 0) => {
    for (const l of wrap(font, t, size, W - 2 * M - indent)) { if (y < M + size) add(); page.drawText(l, { x: M + indent, y: y - size, size, font, color }); y -= size * 1.55; }
  };
  add();
  page.drawRectangle({ x: 0, y: H - 96, width: W, height: 96, color: rgb(.08, .21, .32) });
  page.drawText('INTWEEN Atlas · 제안서 도구', { x: M, y: H - 38, size: 10, font, color: rgb(1, 1, 1) });
  page.drawText('제안요청서 개정 비교', { x: M, y: H - 68, size: 22, font, color: rgb(1, 1, 1) }); y = H - 120;
  text(`기존 · ${String(report.before).slice(0, 120)}`); text(`개정 · ${String(report.after).slice(0, 120)}`); y -= 6;
  text(`추출 텍스트 변경률 ${Number(report.change) || 0}% · 추가 ${Number(report.added) || 0}줄 · 삭제 ${Number(report.removed) || 0}줄`, 12, rgb(.08, .4, .36)); y -= 10;
  for (const [title, lines] of [['개정본에서 추가된 내용', report.newLines], ['기존본에서 삭제된 내용', report.oldLines]]) {
    text(title, 14, rgb(.08, .4, .36)); y -= 2;
    (Array.isArray(lines) ? lines : []).slice(0, 12).forEach((l, i) => { text(`${i + 1}. ${String(l).slice(0, 300)}`, 10.5, undefined, 8); y -= 3; });
    if (!lines?.length) text('해당 없음'); y -= 8;
  }
  text('본문을 줄 단위로 비교했습니다. 배치·서식 변경은 변경률에 포함되지 않습니다.', 9, rgb(.4, .45, .5));
  return pdf.save();
}
