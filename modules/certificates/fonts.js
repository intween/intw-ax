/**
 * Noto Sans KR 글리프 묶음. @fontsource는 한글을 유니코드 범위별 조각(0~119)으로 나눠 두므로,
 * 문서에 실제로 쓰는 글자가 들어 있는 조각만 골라 임베드하고 글자 단위로 알맞은 조각을 쓴다.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const dir = () => path.join(process.cwd(), 'node_modules', '@fontsource', 'noto-sans-kr');
const blocksCache = new Map(), fileCache = new Map();

function parseRanges(spec) {
  return spec.split(',').map(part => {
    const [a, b] = part.trim().replace(/^U\+/i, '').split('-');
    return [parseInt(a, 16), parseInt(b ?? a, 16)];
  });
}
async function blocks(weight) {
  if (!blocksCache.has(weight)) {
    blocksCache.set(weight, readFile(path.join(dir(), `${weight}.css`), 'utf8').then(css => {
      const out = [];
      for (const m of css.matchAll(/url\(\.\/files\/(noto-sans-kr-[^)]*?-normal)\.woff2\)[^}]*?unicode-range:\s*([^;]+);/g)) out.push({ file: `${m[1]}.woff`, ranges: parseRanges(m[2]) });
      return out;
    }));
  }
  return blocksCache.get(weight);
}
function file(name) {
  if (!fileCache.has(name)) fileCache.set(name, readFile(path.join(dir(), 'files', name)));
  return fileCache.get(name);
}

/** text에 쓰이는 글자만 덮는 폰트 묶음. width()/draw()는 글자별로 조각을 바꿔 가며 계산·그린다. */
export async function loadFontSet(pdf, weight, text) {
  const list = await blocks(weight), chosen = new Map(), cpToBlock = new Map();
  for (const ch of new Set([...String(text), ' '])) {
    const cp = ch.codePointAt(0);
    const hits = list.filter(b => b.ranges.some(([lo, hi]) => cp >= lo && cp <= hi));
    // 한글 완성형은 번호 조각에만 있고 korean/latin 조각과 겹치지 않는다. 겹치면 앞쪽 조각을 쓴다.
    if (hits.length) cpToBlock.set(cp, hits[0].file);
  }
  for (const name of new Set(cpToBlock.values())) chosen.set(name, await pdf.embedFont(await file(name), { subset: true }));
  const fontOf = ch => chosen.get(cpToBlock.get(ch.codePointAt(0)));
  function runs(str) {
    const out = [];
    for (const ch of String(str)) {
      const f = fontOf(ch); if (!f) continue;
      const last = out.at(-1); if (last && last.font === f) last.text += ch; else out.push({ font: f, text: ch });
    }
    return out;
  }
  const width = (str, size) => runs(str).reduce((sum, r) => sum + r.font.widthOfTextAtSize(r.text, size), 0);
  return {
    width,
    draw(page, str, { x, y, size, color }) {
      for (const r of runs(str)) { page.drawText(r.text, { x, y, size, font: r.font, color }); x += r.font.widthOfTextAtSize(r.text, size); }
    },
  };
}
