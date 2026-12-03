// HWP → HWPX 변환 worker. 파일은 브라우저 밖으로 나가지 않는다. vendor/ 파일은 빌드 때 node_modules에서 복사된다.
import init, { HwpDocument } from './vendor/rhwp.js';
import { unzipSync, zipSync, strFromU8, strToU8 } from './vendor/fflate.js';
import { hwpToHwpx } from './vendor/hwpx-from-hwp.js';

let ctx = null, last = '';
self.measureTextWidth = (font, text) => {
  ctx ??= new OffscreenCanvas(1, 1).getContext('2d');
  if (font !== last) { ctx.font = font; last = font; }
  return ctx.measureText(text).width;
};
const ready = init({ module_or_path: new URL('./vendor/rhwp_bg.wasm', import.meta.url) });

self.onmessage = async ({ data }) => {
  try {
    await ready;
    const result = hwpToHwpx(new Uint8Array(data), { HwpDocument, unzipSync, zipSync, strFromU8, strToU8 });
    self.postMessage(result, [result.output.buffer]);
  } catch (error) {
    self.postMessage({ error: error?.message || '변환에 실패했습니다.' });
  }
};
