/**
 * 큰 한글 문서(사진이 많은 세부계획안·제안요청서)를 서버 한도(요청 4MB) 안에서 다루는 방법:
 * 브라우저에서 그림(BinData)·미리보기 그림을 뺀 '뼈대 HWPX'만 서버로 보내고,
 * 서버가 고친 뼈대를 받으면 원본의 그림을 다시 끼워 넣는다. 글(XML)은 서버, 그림은 브라우저에만 있다.
 */
import { strToU8, unzipSync, zipSync } from 'fflate';

const HEAVY = /^(BinData\/|Preview\/PrvImage)/i;
const order = names => ['mimetype', ...names.filter(n => n !== 'mimetype')];
const pack = files => {
  const out = {};
  for (const name of order(Object.keys(files))) out[name] = [files[name], { level: name === 'mimetype' ? 0 : 6 }];
  if (!files.mimetype) out.mimetype = [strToU8('application/hwp+zip'), { level: 0 }];
  return zipSync(out, { mtime: new Date(Date.UTC(2020, 0, 1)) });
};

/** 그림을 뺀 뼈대와 뺀 크기. */
export function stripBinaries(bytes) {
  const files = unzipSync(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
  let removed = 0;
  for (const name of Object.keys(files)) if (HEAVY.test(name)) { removed += files[name].length; delete files[name]; }
  return { bytes: pack(files), removed };
}

/** 서버가 고친 뼈대(filled)에 원본(original)의 그림을 되돌린다. 뼈대에 있는 항목은 뼈대 것을 쓴다. */
export function restoreBinaries(filled, original) {
  const done = unzipSync(filled instanceof Uint8Array ? filled : new Uint8Array(filled));
  const source = unzipSync(original instanceof Uint8Array ? original : new Uint8Array(original));
  for (const [name, data] of Object.entries(source)) if (!(name in done)) done[name] = data;
  return pack(done);
}

export const SERVER_LIMIT = 4 * 1024 * 1024 - 200_000;
/** 서버에 보낼 사본: 한도 안이면 그대로, 큰 HWPX는 그림을 뺀 뼈대(HWP는 먼저 HWPX로 바꿔서 넘긴다). */
export async function serverCopy(file) {
  if (file.size <= SERVER_LIMIT) return file;
  if (!/\.hwpx$/i.test(file.name)) throw new Error('4MB가 넘는 PDF는 보낼 수 없습니다. HWP·HWPX로 올리거나 필요한 쪽만 남겨 주세요.');
  const { bytes } = stripBinaries(new Uint8Array(await file.arrayBuffer()));
  if (bytes.length > SERVER_LIMIT) throw new Error('그림을 빼도 본문이 4MB를 넘습니다. 문서를 나눠 주세요.');
  return new File([bytes], file.name, { type: 'application/hwp+zip' });
}
