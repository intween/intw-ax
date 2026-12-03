/**
 * HWP 5 → HWPX 변환(rhwp 엔진). 브라우저 worker와 Node 테스트가 같은 코드를 쓰도록 엔진·ZIP 함수는 주입받는다.
 * 한컴이 읽는 HWPX(표 크기·셀 주소·쪽 설정 포함)를 rhwp가 만들고, 여기서는 문서 스크립트 항목만 걷어 낸다.
 */
export const HWP_LIMIT = 40 * 1024 * 1024; // 브라우저 변환 한도. 서버에는 그림을 뺀 뼈대만 보낸다.
const HWPX_OUT_LIMIT = 80 * 1024 * 1024;
const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const SCRIPT_ENTRY = /^Scripts\//i;
const SCRIPT_ITEM = /<opf:item\b[^>]*\bhref="Scripts\/[^"]*"[^>]*\/>/gi;

export function hwpToHwpx(bytes, { HwpDocument, unzipSync, zipSync, strFromU8, strToU8 }) {
  if (!bytes?.length || bytes.length > HWP_LIMIT) throw new Error('40MB 이하의 HWP 5 문서를 선택하세요.');
  if (OLE.some((b, i) => bytes[i] !== b)) throw new Error('HWP 5 형식이 아닙니다. 한컴오피스에서 HWPX로 저장해 다시 시도하세요.');
  let doc, raw;
  try {
    doc = new HwpDocument(bytes);
    raw = doc.exportHwpx();
  } catch {
    throw new Error('HWP를 변환하지 못했습니다. 암호·배포용 문서이거나 손상된 파일일 수 있습니다. 한컴오피스에서 HWPX로 저장해 다시 시도하세요.');
  } finally {
    try { doc?.free?.(); } catch {}
  }
  return cleanHwpx(raw, { unzipSync, zipSync, strFromU8, strToU8 });
}

/** 스크립트 항목을 빼고, mimetype을 첫 항목·무압축으로 다시 묶는다. */
export function cleanHwpx(raw, { unzipSync, zipSync, strFromU8, strToU8 }) {
  const files = unzipSync(raw);
  const mime = files.mimetype ? strFromU8(files.mimetype).trim() : '';
  const out = { mimetype: [strToU8(mime === 'application/hwp+zip' ? mime : 'application/hwp+zip'), { level: 0 }] };
  const xml = [], names = [];
  for (const [name, data] of Object.entries(files)) {
    if (name === 'mimetype' || name.endsWith('/') || SCRIPT_ENTRY.test(name)) continue;
    let bytes = data;
    if (name === 'Contents/content.hpf') bytes = strToU8(strFromU8(data).replace(SCRIPT_ITEM, ''));
    out[name] = bytes;
    if (/\.(xml|hpf)$/i.test(name)) { xml.push(strFromU8(bytes)); names.push(name); }
  }
  const output = zipSync(out, { level: 6, mtime: new Date(Date.UTC(2020, 0, 1)) });
  if (output.length > HWPX_OUT_LIMIT) throw new Error('변환 HWPX가 80MB 제한을 초과했습니다.');
  return { output, xml, names };
}
