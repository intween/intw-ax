// 참가자격·실적요건 추출 — FormFill.gs extractQualifications_ 이식. 문장을 그대로 보여 주고 추론하지 않는다.
const HINTS = ['유사용역', '유사실적', '동종용역', '수행실적', '납품실적', '실적이 있는', '참가자격', '참가 자격', '자격요건', '면허', '등록증', '제한경쟁',
  '지역제한', '소재', '중소기업', '여성기업', '장애인기업', '직접생산', '신용평가', '재무상태', '경영상태'];
const NUMERIC = /(\d+)\s*(?:건|년|개월|억|천만|백만|%|퍼센트)\s*이상|이상의\s*실적/;
export function extractQualifications(text, limit = 10) {
  if (!text) return [];
  const chunks = String(text).replace(/([.。])\s+/g, '$1\n').split(/\n|[○ㅇ□▣◦·]\s|(?:^|\s)-\s/);
  const seen = new Set(), out = [];
  for (const raw of chunks) {
    const t = raw.replace(/\s+/g, ' ').trim();
    if (t.length < 10 || t.length > 160 || !HINTS.some((w) => t.includes(w)) || /[·․…]{3,}/.test(t)) continue;
    const key = t.replace(/\s/g, '');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ text: t, numeric: NUMERIC.test(t) });
  }
  return out.sort((a, b) => Number(b.numeric) - Number(a.numeric)).slice(0, limit);
}
