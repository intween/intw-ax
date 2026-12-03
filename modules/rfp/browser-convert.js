const LIMIT = 40 * 1024 * 1024, OUT_LIMIT = 80 * 1024 * 1024;

export async function convertLegacyHwp(file, setProgress) {
  if (!/\.hwp$/i.test(file.name) || !file.size || file.size > LIMIT) {
    throw new Error('40MB 이하의 HWP 5 문서를 선택하세요.');
  }
  setProgress({ phase: '브라우저에서 파일 읽는 중', pct: null });
  const buffer = await file.arrayBuffer();
  setProgress({ phase: '변환기를 불러오고 HWPX로 바꾸는 중 (처음 한 번은 수십 초 걸릴 수 있습니다)', pct: null });
  const result = await new Promise((resolve, reject) => {
    const worker = new Worker('/rfp/hwp-converter.worker.mjs', { type: 'module' });
    const finish = (error, data) => {
      clearTimeout(timer);
      worker.terminate();
      if (error) reject(new Error(`${error} 한컴오피스에서 HWPX로 저장해 다시 시도할 수 있습니다.`));
      else resolve(data);
    };
    const timer = setTimeout(() => finish('변환 시간이 90초를 넘었습니다.'), 90_000);
    worker.onmessage = ({ data }) => finish(data.error, data);
    worker.onerror = () => finish('브라우저 변환기를 실행하지 못했습니다.');
    worker.postMessage(buffer, [buffer]);
  });
  setProgress({ phase: '변환된 문서 구조 검증 중', pct: null });
  if (!result.output?.length || result.output.length > OUT_LIMIT || !result.xml?.length ||
      !result.names?.some(name => /^Contents\/section\d+\.xml$/.test(name))) {
    throw new Error('변환된 HWPX에 본문이 없습니다.');
  }
  const parser = new DOMParser();
  for (const xml of result.xml) {
    if (/<!DOCTYPE|<!ENTITY/i.test(xml) || parser.parseFromString(xml, 'application/xml').getElementsByTagName('parsererror').length) {
      throw new Error('변환된 HWPX의 XML 형식을 확인하지 못했습니다.');
    }
  }
  return new File([result.output], file.name.replace(/\.hwp$/i, '_변환.hwpx'), { type: 'application/hwp+zip' });
}
