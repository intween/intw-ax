/**
 * 큰 한글 문서(사진이 많은 세부계획안·제안요청서)를 서버 한도(요청 4MB) 안에서 다루는 방법:
 * 브라우저에서 그림(BinData)·미리보기 그림을 뺀 '뼈대 HWPX'만 서버로 보내고,
 * 서버가 고친 뼈대를 받으면 원본의 그림을 다시 끼워 넣는다. 글(XML)은 서버, 그림은 브라우저에만 있다.
 */
import { strToU8, unzipSync, zipSync } from 'fflate';

const HEAVY = /^(BinData\/|Preview\/PrvImage)/i;
const order = names => ['mimetype', ...names.filter(n => n !== 'mimetype')];
// 그림은 빠르게(level 1: 원본 크기를 크게 키우지 않으면서 수십 MB도 몇 초 안에), 글은 보통(level 6).
const levelOf = name => (name === 'mimetype' ? 0 : HEAVY.test(name) ? 1 : 6);
const pack = files => {
  const out = {};
  for (const name of order(Object.keys(files))) out[name] = [files[name], { level: levelOf(name) }];
  if (!files.mimetype) out.mimetype = [strToU8('application/hwp+zip'), { level: 0 }];
  return zipSync(out, { mtime: new Date(Date.UTC(2020, 0, 1)) });
};

/** 그림을 뺀 뼈대와 뺀 크기. */
// 브라우저에서도 서버와 같은 폭탄 방어를 한다(그림이 아닌 항목: 12MB·압축 200배, 전체 160MB).
const TEXT_ENTRY = 12 * 1024 * 1024, TEXT_RATIO = 200, TOTAL = 160 * 1024 * 1024;
const unzipSafe = (input, filter) => { try { return unzipSync(input, { filter }); } catch (e) { if (e?.userMessage) throw e; throw Object.assign(new Error('HWPX 파일을 열지 못했습니다. 손상되었거나 지원하지 않는 압축입니다. 한글에서 다시 저장해 올려 주세요.'), { userMessage: true }); } };
export function stripBinaries(bytes) {
  const input = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let removed = 0, count = 0, total = 0;
  // 그림은 풀지도 않는다(filter가 false면 건너뜀). 크기만 센다.
  const files = unzipSafe(input, file => {
    if (HEAVY.test(file.name)) { removed += file.originalSize; count++; return false; }
    if (file.originalSize > TEXT_ENTRY || file.originalSize / Math.max(1, file.size) > TEXT_RATIO || (total += file.originalSize) > TOTAL) {
      throw Object.assign(new Error(`문서 본문(항목: ${file.name})이 비정상적으로 커서(크기·압축 비율 제한 초과) 처리할 수 없습니다. 한글에서 다시 저장해 올려 주세요.`), { userMessage: true });
    }
    return true;
  });
  return { bytes: pack(files), removed, count };
}

/** 서버가 고친 뼈대(filled)에 원본(original)의 그림을 되돌린다. 뼈대에 있는 항목은 뼈대 것을 쓴다. */
export function restoreBinaries(filled, original) {
  const done = unzipSync(filled instanceof Uint8Array ? filled : new Uint8Array(filled));
  // 원본에서는 뼈대에 없는 항목(그림)만 푼다.
  const source = unzipSync(original instanceof Uint8Array ? original : new Uint8Array(original), { filter: file => HEAVY.test(file.name) && !Object.hasOwn(done, file.name) });
  for (const [name, data] of Object.entries(source)) if (!Object.hasOwn(done, name)) done[name] = data;
  return pack(done);
}

export const SERVER_LIMIT = 4 * 1024 * 1024 - 200_000;
/** 서버에 보낼 사본: 한도 안이면 그대로, 큰 HWPX는 그림을 뺀 뼈대(HWP는 먼저 HWPX로 바꿔서 넘긴다). */
export const STRIP_ABOVE = 1024 * 1024;
/** 서버로 보낼 때 그림을 뺄 문서인가: HWPX이고 1MB를 넘으면 뺀다(서버가 큰 그림을 풀지 않게, 4MB 본문 한도도 피한다). */
export const needsSkeleton = file => /\.hwpx$/i.test(file?.name || '') && file.size > STRIP_ABOVE;
export async function serverCopy(file) {
  if (!needsSkeleton(file) && file.size <= SERVER_LIMIT) return file;
  if (!/\.hwpx$/i.test(file.name)) throw new Error('4MB가 넘는 PDF는 보낼 수 없습니다. HWP·HWPX로 올리거나 필요한 쪽만 남겨 주세요.');
  const { bytes } = stripBinaries(new Uint8Array(await file.arrayBuffer()));
  if (bytes.length > SERVER_LIMIT) throw new Error('그림을 빼도 본문이 4MB를 넘습니다. 문서를 나눠 주세요.');
  return new File([bytes], file.name, { type: 'application/hwp+zip' });
}
