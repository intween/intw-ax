import { createHash } from 'node:crypto';

export function identifyPerformance(row) {
  if (!row.record_key) {
    const identity = JSON.stringify([row.title, row.client, row.issuer, row.year, row.contract_on, row.contract_period, row.started_on, row.ended_on]);
    row.record_key = 'auto-' + createHash('sha256').update(identity).digest('hex');
  }
  return row;
}
