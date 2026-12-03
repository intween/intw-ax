export function suggestedSelection(tables, recommendation) {
  // A repeated table can hold the same records as another table, so use the largest usable capacity.
  const capacity = kind => Math.max(0, ...tables.filter(table => table.kind === kind).map(table => table.availableRows || 0));
  const choose = (rows, maximum) => [...new Set(rows.map(row => row.id).filter(id => typeof id === 'string' && id))].slice(0, maximum);
  return {
    staff: choose(recommendation.people, Math.min(6, capacity('staff'))),
    performance: choose(recommendation.matches, Math.min(10, capacity('performance'))),
  };
}
