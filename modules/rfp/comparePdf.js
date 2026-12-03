/** 버전 비교 PDF — pdf-lib + 번들 Noto Sans KR(한글·라틴·숫자 조각). 서버에서 외부 호출 없이 생성한다. */
import { PDFDocument, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { loadFontSet } from '../certificates/fonts.js';

const clean = v => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ');
function wrap(font, text, size, width) {
  const lines = []; let line = '';
  for (const ch of clean(text)) {
    if (font.width(line + ch, size) > width && line) { lines.push(line); line = ch.trim() ? ch : ''; } else line += ch;
  }
  if (line) lines.push(line); return lines;
}

/** 그릴 문구 목록(제목·크기·색·들여쓰기). 폰트 조각을 고르려고 그리기 전에 먼저 모은다. */
function blocks(report) {
  const teal = rgb(.08, .4, .36), out = [];
  const push = (t, size = 10.5, color = rgb(.14, .2, .28), indent = 0, gap = 0) => out.push({ t: clean(t), size, color, indent, gap });
  push(`기존 · ${String(report.before).slice(0, 120)}`);
  push(`개정 · ${String(report.after).slice(0, 120)}`, undefined, undefined, 0, 6);
  push(`추출 텍스트 변경률 ${Number(report.change) || 0}% · 추가 ${Number(report.added) || 0}줄 · 삭제 ${Number(report.removed) || 0}줄`, 12, teal, 0, 10);
  for (const [title, lines] of [['개정본에서 추가된 내용', report.newLines], ['기존본에서 삭제된 내용', report.oldLines]]) {
    push(title, 14, teal, 0, 2);
    const list = (Array.isArray(lines) ? lines : []).slice(0, 12);
    list.forEach((l, i) => push(`${i + 1}. ${String(l).slice(0, 300)}`, 10.5, undefined, 8, 3));
    if (!list.length) push('해당 없음');
    out[out.length - 1].gap += 8;
  }
  push('본문을 줄 단위로 비교했습니다. 배치·서식 변경은 변경률에 포함되지 않습니다.', 9, rgb(.4, .45, .5));
  return out;
}

export async function comparisonPdf(report) {
  const pdf = await PDFDocument.create(); pdf.registerFontkit(fontkit);
  const items = blocks(report);
  const header = ['INTWEEN Atlas · 제안서 도구', '제안요청서 개정 비교'];
  const font = await loadFontSet(pdf, 400, [...header, ...items.map(b => b.t)].join(''));
  const W = 595, H = 842, M = 48; let page, y;
  const add = () => { page = pdf.addPage([W, H]); y = H - M; };
  add();
  page.drawRectangle({ x: 0, y: H - 96, width: W, height: 96, color: rgb(.08, .21, .32) });
  font.draw(page, header[0], { x: M, y: H - 38, size: 10, color: rgb(1, 1, 1) });
  font.draw(page, header[1], { x: M, y: H - 68, size: 22, color: rgb(1, 1, 1) }); y = H - 120;
  for (const b of items) {
    for (const l of wrap(font, b.t, b.size, W - 2 * M - b.indent)) {
      if (y < M + b.size) add();
      font.draw(page, l, { x: M + b.indent, y: y - b.size, size: b.size, color: b.color }); y -= b.size * 1.55;
    }
    y -= b.gap;
  }
  return pdf.save();
}
