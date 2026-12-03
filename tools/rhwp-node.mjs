// Node에서 브라우저와 같은 rhwp(WASM) 변환을 쓴다. 글자 폭은 근사값(전각 1em, 반각 0.5em)이다.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { initSync, HwpDocument } from '@rhwp/core';
import { hwpToHwpx } from '../modules/rfp/hwpx-from-hwp.js';

const require = createRequire(import.meta.url);
let ready = false;
export function convertHwpInNode(bytes) {
  if (!ready) {
    globalThis.measureTextWidth ??= (font, text) => {
      const px = Number(/([0-9.]+)px/.exec(font)?.[1]) || 13.3;
      return [...text].reduce((w, ch) => w + (ch.charCodeAt(0) > 0x2e7f ? px : px / 2), 0);
    };
    initSync({ module: readFileSync(require.resolve('@rhwp/core/rhwp_bg.wasm')) });
    ready = true;
  }
  return hwpToHwpx(bytes, { HwpDocument, unzipSync, zipSync, strFromU8, strToU8 });
}
