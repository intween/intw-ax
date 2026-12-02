/** 제안요청서 개정 비교 — RfpReview.gs compareRfpVersions 이식. 줄 단위 다중집합 차이. */
const PRIORITY = /마감|제출|기한|배점|인력|실적|자격|예산|\d+\s*(?:원|년|월|일|점|명)/;
export function toLines(text) {
  return String(text || '').split(/\r?\n/).map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
}
function difference(source, reference) {
  const counts = new Map();
  for (const l of reference) counts.set(l, (counts.get(l) || 0) + 1);
  return source.filter(l => { const c = counts.get(l) || 0; if (c) counts.set(l, c - 1); return !c; });
}
function highlights(lines) {
  return lines.map((line, i) => ({ line, i })).sort((a, b) => Number(PRIORITY.test(b.line)) - Number(PRIORITY.test(a.line)) || a.i - b.i)
    .slice(0, 12).map(x => x.line.slice(0, 240));
}
export function compareTexts(beforeName, beforeText, afterName, afterText) {
  const before = toLines(beforeText), after = toLines(afterText);
  if (!before.length) throw new Error(`${beforeName}의 본문을 읽지 못했습니다.`);
  if (!after.length) throw new Error(`${afterName}의 본문을 읽지 못했습니다.`);
  const removed = difference(before, after), added = difference(after, before);
  return {
    before: beforeName, after: afterName, added: added.length, removed: removed.length,
    change: Math.round(100 * (added.length + removed.length) / (before.length + after.length)),
    newLines: highlights(added), oldLines: highlights(removed),
  };
}
