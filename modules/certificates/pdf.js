/**
 * 증명서 PDF — pdf-lib + 번들 Noto Sans KR. 정식 증명서처럼 띄운 제목, 테두리 표, 증명문구,
 * 발급일, 회사명·대표이사와 (선택) 직인 이미지를 A4 한 장에 그린다. 외부 호출 없음.
 */
import { PDFDocument, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { loadFontSet } from './fonts.js';
import { CERT_KINDS, spaceOut } from '../rfp/certificate.js';

const clean = v => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ');
function wrap(set, text, size, width) {
  // 띄어쓰기 단위로 줄을 나눠 "다." 같은 글자만 다음 줄로 떨어지지 않게 한다. 한 단어가 한 줄보다 길면 글자 단위로 자른다.
  const lines = [];
  for (const para of clean(text).split(/\s*\n\s*/)) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (set.width(next, size) <= width) { line = next; continue; }
      if (line) lines.push(line);
      line = '';
      for (const ch of word) {
        if (line && set.width(line + ch, size) > width) { lines.push(line); line = ch; } else line += ch;
      }
    }
    lines.push(line);
  }
  return lines;
}

/** 표와 문구를 구성하는 값(그리기와 분리해 테스트한다). 비어 있는 값은 빈 칸으로 둔다. */
export function certificateView(person, company = {}) {
  const kind = person.kind === 'career' ? 'career' : 'employment';
  const name = spaceOut(person.name);
  const rows = kind === 'career'
    ? [[['성 명', name], ['주민등록번호', person.rrn]], [['주 소', person.address]], [['근무기간', person.period]],
      [['부 서', person.dept], ['직 위', person.title]], [['담당업무', person.duty]], [['용 도', person.purpose]]]
    : [[['성 명', name], ['주민등록번호', person.rrn]], [['주 소', person.address]], [['부 서', person.dept], ['직 위', person.title]],
      [['재직기간', person.period]], [['용 도', person.purpose]]];
  return {
    kind, title: spaceOut(CERT_KINDS[kind]), rows, sentence: person.sentence, issued: person.issuedText,
    company: String(company.name || '주식회사 인트윈'), ceo: String(company.ceo || ''), address: String(company.address || ''),
  };
}

export async function certificatePdf(person, { company = {}, seal } = {}) {
  const view = certificateView(person, company);
  const pdf = await PDFDocument.create(); pdf.registerFontkit(fontkit);
  const corpus = [view.title, view.sentence, view.issued, view.company, view.ceo, view.address, '대표이사 (인)', ...view.rows.flat(2)].join('');
  const font = await loadFontSet(pdf, 400, corpus), heavy = await loadFontSet(pdf, 700, corpus);
  pdf.setTitle(`${CERT_KINDS[view.kind]} - ${person.name}`); pdf.setProducer('INTWEEN Atlas'); pdf.setCreator('INTWEEN Atlas');
  const W = 595.28, H = 841.89, M = 64, tableW = W - 2 * M;
  const page = pdf.addPage([W, H]), ink = rgb(.08, .08, .1), line = rgb(.15, .15, .18), shade = rgb(.93, .94, .96);
  const centered = (text, y, size, f = font) => f.draw(page, text, { x: (W - f.width(text, size)) / 2, y, size, color: ink });

  // 제목 + 이중 밑줄
  centered(view.title, H - 150, 30, heavy);
  const tw = heavy.width(view.title, 30) + 40, tx = (W - tw) / 2;
  page.drawLine({ start: { x: tx, y: H - 162 }, end: { x: tx + tw, y: H - 162 }, thickness: 1.4, color: line });
  page.drawLine({ start: { x: tx, y: H - 166 }, end: { x: tx + tw, y: H - 166 }, thickness: .5, color: line });

  // 표: 항목 칸은 음영, 값 칸은 줄바꿈. 칸 수가 2면 반반 나눈다.
  let y = H - 210; const pad = 9, size = 11.5, lh = 17, labelW = 82;
  for (const cells of view.rows) {
    const colW = tableW / cells.length, valueW = colW - labelW - 2 * pad;
    const wrapped = cells.map(([, value]) => wrap(font, value, size, valueW));
    const h = Math.max(36, Math.max(...wrapped.map(l => l.length)) * lh + 2 * pad);
    cells.forEach(([label], i) => {
      const x = M + i * colW;
      page.drawRectangle({ x, y: y - h, width: colW, height: h, borderColor: line, borderWidth: .8 });
      page.drawRectangle({ x, y: y - h, width: labelW, height: h, color: shade, borderColor: line, borderWidth: .8 });
      font.draw(page, label, { x: x + (labelW - font.width(label, size)) / 2, y: y - h / 2 - size * .35, size, color: ink });
      const lines = wrapped[i], top = y - h / 2 + (lines.length * lh) / 2 - size - (lh - size) / 2 + 3;
      lines.forEach((l, n) => font.draw(page, l, { x: x + labelW + pad, y: top - n * lh, size, color: ink }));
    });
    y -= h;
  }

  // 증명문구
  y -= 72;
  for (const l of wrap(heavy, view.sentence, 14, tableW - 20)) { centered(l, y, 14, heavy); y -= 28; }

  // 발급일
  y -= 46; centered(view.issued, y, 15);

  // 회사명·대표이사·직인
  y -= 78; centered(view.company, y, 22, heavy);
  if (view.address) { y -= 22; centered(view.address, y, 10.5); }
  y -= 38;
  const ceo = `대표이사   ${view.ceo}`.trimEnd(), stamp = '(인)';
  const total = font.width(ceo, 14) + 14 + font.width(stamp, 12), sx = (W - total) / 2;
  font.draw(page, ceo, { x: sx, y, size: 14, color: ink });
  const ix = sx + font.width(ceo, 14) + 14;
  if (seal?.bytes) {
    try {
      const img = seal.type === 'png' ? await pdf.embedPng(seal.bytes) : await pdf.embedJpg(seal.bytes);
      const d = img.scale(Math.min(64 / img.width, 64 / img.height));
      page.drawImage(img, { x: ix + 6 - d.width / 2 + 4, y: y + 6 - d.height / 2, width: d.width, height: d.height });
    } catch { font.draw(page, stamp, { x: ix, y, size: 12, color: ink }); }
  } else font.draw(page, stamp, { x: ix, y, size: 12, color: ink });
  return pdf.save();
}
