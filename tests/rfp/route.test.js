import test from 'node:test';
import assert from 'node:assert/strict';
import { POST, GET } from '../../app/api/rfp/[action]/route.js';
import { registerRfpAuth, resetRfpAuth } from '../../modules/rfp/guard.js';
import { archive, table } from '../../modules/rfp/fixtures.js';

const params = action => ({ params: Promise.resolve({ action }) });
const req = (body, headers = {}) => new Request('http://x/api/rfp/a', { method: 'POST', headers, body });

test('인증 미연결: 모든 액션 503, 본문 처리 전에 차단', async () => {
  resetRfpAuth();
  for (const a of ['analyze', 'fill', 'status', 'nope']) {
    const r = await (a === 'status' ? GET : POST)(req(a === 'status' ? undefined : 'x'), params(a));
    assert.equal(r.status, 503); assert.equal((await r.json()).error.code, 'AUTH_NOT_CONNECTED');
  }
});
test('연결 후: member 403, editor 처리, 오류는 일반화', async () => {
  let who = { userId: 'u', role: 'member', approved: true };
  registerRfpAuth(async () => who);
  assert.equal((await POST(req('{}', { 'content-type': 'application/json' }), params('documents'))).status, 403);
  who = { userId: 'u', role: 'editor', approved: true };
  const ok = await POST(req(JSON.stringify({ items: [{ name: '합성', expiryDate: '2000-01-01' }] }), { 'content-type': 'application/json' }), params('documents'));
  assert.equal(ok.status, 200); assert.equal(ok.headers.get('cache-control'), 'no-store'); assert.equal((await ok.json()).items[0].status, 'expired');
  assert.equal((await POST(req('{}'), params('nope'))).status, 404);
  const bad = await POST(req('not json'), params('documents'));
  assert.equal(bad.status, 500); assert.doesNotMatch(JSON.stringify(await bad.json()), /JSON|Unexpected/);
  const fd = new FormData(); fd.set('file', new File([archive([table([['성명'], ['']])])], '서식.hwpx'));
  const r = await POST(new Request('http://x', { method: 'POST', body: fd }), params('analyze')); assert.equal(r.status, 200);
  const pdf = await POST(req(JSON.stringify({ before: 'a', after: 'b', change: 1, added: 1, removed: 0, newLines: ['x'], oldLines: [] }), { 'content-type': 'application/json' }), params('compare-pdf'));
  assert.equal(pdf.headers.get('content-type'), 'application/pdf'); assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');
  resetRfpAuth();
});
