// 빌드·개발 전에 HWP 엔진(rhwp, MIT)과 ZIP(fflate, MIT) 브라우저 파일을 public/rfp/vendor로 복사한다. vendor/는 Git에 넣지 않는다.
import { copyFile, mkdir } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const out = new URL('public/rfp/vendor/', root);
await mkdir(out, { recursive: true });
const files = [
  ['node_modules/@rhwp/core/rhwp.js', 'rhwp.js'],
  ['node_modules/@rhwp/core/rhwp_bg.wasm', 'rhwp_bg.wasm'],
  ['node_modules/@rhwp/core/LICENSE', 'rhwp.LICENSE.txt'],
  ['node_modules/fflate/esm/browser.js', 'fflate.js'],
  ['node_modules/fflate/LICENSE', 'fflate.LICENSE.txt'],
  ['modules/rfp/hwpx-from-hwp.js', 'hwpx-from-hwp.js'],
];
for (const [from, to] of files) await copyFile(new URL(from, root), new URL(to, out));
console.log(`rhwp vendor files copied (${files.length})`);
