import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../../modules/rfp/handler.js';
import { archive, table } from './fixtures.js';

const params = (action) => ({ params: Promise.resolve({ action }) });
const req = (body, headers = {}) => new Request('http://x/api/rfp/a', { method: 'POST', headers, body });

test('RFP routes require approved sessions before handling the body', async () => {
  let role = 'unavailable';
  const handle = createHandler(async () => ({ role }), async () => { throw new Error('Must not query'); }, () => true);
  assert.equal((await handle(req('invalid'), params('fill'))).status, 503);
  role = 'signed_out';
  assert.equal((await handle(req('invalid'), params('fill'))).status, 401);
  role = 'pending';
  assert.equal((await handle(req('invalid'), params('fill'))).status, 403);
  role = 'member';
  assert.equal((await handle(req('invalid'), params('certificate'))).status, 403);
  assert.equal((await handle(req('invalid'), params('documents'))).status, 403);
});

test('RFP selection and recommendations use server-supplied scoped data', async () => {
  const records = async () => ({
    staff: [{ id: 'S1', name: '합성 인력', email: 'synthetic@example.test', career: '10년', careerVerified: false }],
    performance: [{ id: 'P1', taskName: '행사 운영', amount: '100' }],
  });
  const handle = createHandler(async () => ({ role: 'member' }), records, () => true);
  const visible = await handle(new Request('http://x'), params('candidates'));
  assert.equal(visible.status, 200);
  assert.doesNotMatch(JSON.stringify(await visible.json()), /@|amount/);
  const forged = { name: '행사', body: '경력 5년 이상', staff: [{ id: 'S2', name: '외부 후보' }], performances: [] };
  const response = await handle(req(JSON.stringify(forged)), params('recommend'));
  const result = await response.json();
  assert.equal(result.people[0].name, '합성 인력');
  assert.equal(result.people[0].meets, false);
  assert.deepEqual(result.matches.map((row) => row.id), ['P1']);
});

test('RFP owner can analyze, validate an operation, and download PDF', async () => {
  const handle = createHandler(async () => ({ role: 'owner' }), async () => ({}), (request) => request.headers.get('origin') === 'http://x');
  assert.equal((await handle(req('{}'), params('documents'))).status, 403);
  const headers = { origin: 'http://x', 'content-type': 'application/json' };
  const ok = await handle(req(JSON.stringify({ items: [{ name: '합성', expiryDate: '2000-01-01' }] }), headers), params('documents'));
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('cache-control'), 'private, no-store');
  assert.equal((await ok.json()).items[0].status, 'expired');
  assert.equal((await handle(req('{}', headers), params('nope'))).status, 404);
  const bad = await handle(req('not json', headers), params('documents'));
  assert.equal(bad.status, 400);
  assert.doesNotMatch(JSON.stringify(await bad.json()), /JSON|Unexpected/);
  const fd = new FormData();
  fd.set('file', new File([archive([table([['성명'], ['']])])], '서식.hwpx'));
  assert.equal((await handle(req(fd, { origin: 'http://x' }), params('analyze'))).status, 200);
  const pdf = await handle(req(JSON.stringify({ before: 'a', after: 'b', change: 1, added: 1, removed: 0, newLines: ['x'], oldLines: [] }), headers), params('compare-pdf'));
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');
});
