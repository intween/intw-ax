/**
 * 채운 HWPX를 브라우저에서 PDF로 만든다. rhwp로 쪽마다 그린 SVG를 캔버스에 옮겨 쪽 이미지 PDF를 만든다.
 * 글자는 이미지로 들어가므로 PDF에서 글자 선택·검색은 되지 않는다. 글꼴은 이 컴퓨터에 있는 글꼴로 대체된다.
 */
import { PDFDocument } from 'pdf-lib';

const MAX_PAGES = 300;
const SCALE = 2; // 96dpi 기준 2배(약 192dpi)
let engine = null;

function loadEngine() {
  engine ??= (async () => {
    const mod = await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ '/rfp/vendor/rhwp.js');
    await mod.default({ module_or_path: '/rfp/vendor/rhwp_bg.wasm' });
    const ctx = document.createElement('canvas').getContext('2d');
    let last = '';
    globalThis.measureTextWidth ??= (font, text) => { if (font !== last) { ctx.font = font; last = font; } return ctx.measureText(text).width; };
    return mod;
  })().catch(error => { engine = null; throw error; });
  return engine;
}

const size = (svg, name) => Number(new RegExp(`<svg[^>]*\\s${name}="([0-9.]+)"`).exec(svg)?.[1]) || 0;

async function pageJpeg(svg) {
  const width = size(svg, 'width') || 793.7, height = size(svg, 'height') || 1122.5;
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * SCALE);
    canvas.height = Math.round(height * SCALE);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('쪽 이미지를 만들지 못했습니다.'))), 'image/jpeg', 0.9));
    return { bytes: new Uint8Array(await blob.arrayBuffer()), width, height };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function hwpxToPdf(bytes, setProgress = () => {}) {
  setProgress({ phase: 'PDF 변환기 준비 중', pct: null });
  let mod;
  try { mod = await loadEngine(); } catch { throw new Error('PDF 변환기를 불러오지 못했습니다. 새로고침 후 다시 시도하세요.'); }
  let doc;
  try { doc = new mod.HwpDocument(bytes); } catch { throw new Error('채운 문서를 PDF로 열지 못했습니다. HWPX로 내려받아 한컴오피스에서 PDF로 저장하세요.'); }
  try {
    const count = doc.pageCount();
    if (!count || count > MAX_PAGES) throw new Error(`PDF는 ${MAX_PAGES}쪽 이하만 만들 수 있습니다.`);
    const pdf = await PDFDocument.create();
    for (let i = 0; i < count; i++) {
      setProgress({ phase: `PDF 만드는 중 (${i + 1}/${count}쪽)`, pct: Math.round((i / count) * 100) });
      const page = await pageJpeg(doc.renderPageSvg(i));
      const image = await pdf.embedJpg(page.bytes);
      const w = page.width * 0.75, h = page.height * 0.75; // px(96dpi) → pt(72dpi)
      pdf.addPage([w, h]).drawImage(image, { x: 0, y: 0, width: w, height: h });
    }
    setProgress({ phase: 'PDF 저장 중', pct: 100 });
    return { bytes: await pdf.save(), pages: count };
  } finally {
    try { doc.free?.(); } catch {}
  }
}
