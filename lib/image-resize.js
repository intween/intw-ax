// 프로필 사진을 브라우저에서 1MB 이하 JPEG로 줄인다(서버도 한 번 더 확인한다). 계산 부분은 테스트한다.
export const MAX_SIDE = 640;

/** 긴 변이 max 를 넘으면 비율을 유지해 줄인 크기. */
export function fitDimensions(width, height, max = MAX_SIDE) {
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** n번째 시도의 화질·축소 비율: 화질을 먼저 낮추고, 그래도 크면 크기를 줄인다. */
export function attempt(n) {
  const qualities = [0.88, 0.8, 0.72, 0.64, 0.56];
  return { quality: qualities[n % qualities.length], scale: 0.8 ** Math.floor(n / qualities.length) };
}

/** 사진 파일 → { blob, width, height }(JPEG, maxBytes 이하). 읽을 수 없으면 예외. */
export async function toJpegUnder(file, maxBytes) {
  if (!file?.type?.startsWith('image/')) throw new Error('이미지 파일을 골라 주세요.');
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error('이 사진은 읽을 수 없습니다. 다른 사진을 골라 주세요.'); });
  const base = fitDimensions(bitmap.width, bitmap.height);
  for (let n = 0; n < 15; n += 1) {
    const { quality, scale } = attempt(n);
    const width = Math.max(1, Math.round(base.width * scale));
    const height = Math.max(1, Math.round(base.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff'; context.fillRect(0, 0, width, height); // 투명 PNG는 흰 배경으로
    context.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (blob && blob.size <= maxBytes) { bitmap.close?.(); return { blob, width, height }; }
  }
  bitmap.close?.();
  throw new Error('사진을 1MB 이하로 줄이지 못했습니다. 더 작은 사진을 골라 주세요.');
}
