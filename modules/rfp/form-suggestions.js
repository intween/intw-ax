export function suggestedSelection(tables, recommendation) {
  // A repeated table can hold the same records as another table, so use the largest usable capacity.
  const capacity = kind => Math.max(0, ...tables.filter(table => table.kind === kind).map(table => table.availableRows || 0));
  // 반복표는 행을 복제해 늘리므로, 이 종류의 표가 있으면 빈 행 수와 무관하게 기본 인원·건수까지 고른다.
  const grows = kind => tables.some(table => table.kind === kind && table.mode === 'repeat' && (table.availableRows || 0) >= 1);
  // 조직도·개인 이력 서식(별지 4호·6호)은 인력 표로 인식되지만 빈 행 수가 0이다 — 인력이 필요한 서식이다.
  const wantsStaff = tables.some(table => table.kind === 'staff' || (table.kind === 'unknown' && table.placeholders > 0));
  const choose = (rows, maximum) => [...new Set(rows.map(row => row.id).filter(id => typeof id === 'string' && id))].slice(0, maximum);
  return {
    staff: choose(recommendation.people, capacity('staff') ? Math.min(6, capacity('staff')) : wantsStaff ? 6 : 0),
    performance: choose(recommendation.matches, grows('performance') ? 10 : Math.min(10, capacity('performance'))),
  };
}
