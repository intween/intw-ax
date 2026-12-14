import test from 'node:test';
import assert from 'node:assert/strict';
import { unzipSync, strFromU8 } from 'fflate';
import { DOMParser } from '@xmldom/xmldom';
import { collectBids, matchKeywords, normalizeBid, parseG2bDate, bidStatus, encodeServiceKey, g2bConfigured } from '../../lib/g2b.mjs';
import { computeLeave, annualStatus, lastDateIn, addMonths } from '../../lib/leave.mjs';
import { validateExpense, parseReceiptText, readReceipt } from '../../lib/expense.mjs';
import { extractQualifications } from '../../lib/qualification.mjs';
import { buildOutline, buildPptx, extractSpec } from '../../lib/proposal.mjs';
import { handleWork, WorkError } from '../../lib/work/handlers.mjs';

test('keyword matching keeps word boundaries and excludes', () => {
  assert.deepEqual(matchKeywords('수업용 방송시스템 구축 제안서', ['축제']), []);
  assert.deepEqual(matchKeywords('지역 축제 운영 용역', ['축제', '운영']), ['축제', '운영']);
  assert.equal(encodeServiceKey('a+b/c='), 'a%2Bb%2Fc%3D');
  assert.equal(encodeServiceKey('a%2Bb'), 'a%2Bb');
  assert.equal(g2bConfigured({}), false);
});

test('G2B dates are KST and invalid dates are rejected', () => {
  assert.equal(parseG2bDate('2026-08-31 18:00'), '2026-08-31T09:00:00.000Z');
  assert.equal(parseG2bDate('202608311800'), '2026-08-31T09:00:00.000Z');
  assert.equal(parseG2bDate('2026-02-31 10:00'), null);
  assert.equal(bidStatus('2026-01-01T00:00:00Z', new Date('2026-01-02Z')), 'closed');
  assert.equal(bidStatus('2026-01-03T00:00:00Z', new Date('2026-01-02Z')), 'urgent');
  assert.equal(bidStatus(null), 'unknown');
});

test('collectBids filters, dedupes, normalizes and surfaces per-operation errors', async () => {
  const item = (no, name, extra = {}) => ({ bidNtceNo: no, bidNtceOrd: '00', bidNtceNm: name, ntceInsttNm: '테스트기관', bidClseDt: '2026-08-31 18:00', asignBdgtAmt: '1,000,000',
    ntceSpecDocUrl1: 'https://example.test/a.hwp', ntceSpecFileNm1: '과업지시서.hwp', bidNtceDtlUrl: 'javascript:alert(1)', ...extra });
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url.includes('Cnstwk')) return { ok: false, status: 500, json: async () => ({}) };
    return { ok: true, json: async () => ({ response: { header: { resultCode: '00' }, body: { totalCount: 3, items: [
      item('1', '2026 창업 행사 운영 용역'), item('1', '2026 창업 행사 운영 용역'), item('2', '청소 행사 용역'), item('3', '무관한 공고')] } } }) };
  };
  const result = await collectBids({ key: 'KEY', keywords: ['행사', '창업'], excludes: ['청소'], fetchImpl, now: new Date('2026-08-01Z') });
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].keywords, '행사, 창업');
  assert.equal(result.rows[0].budget, 1000000);
  assert.equal(result.rows[0].url, null, 'non-http detail URLs are dropped');
  assert.equal(result.rows[0].attachments[0].name, '과업지시서.hwp');
  assert.ok(result.errors.some((e) => e.startsWith('공사')));
  assert.ok(calls.every((url) => url.includes('serviceKey=KEY')));
  assert.equal(normalizeBid({ bidNtceNo: '', bidNtceNm: 'x' }, '용역'), null);
});

test('leave balances use FIFO, honor expiry and flag over-use', () => {
  const rows = [
    { person_name: '가', kind: '발생', on_date: '2026-01-10', hours: 8 },
    { person_name: '가', kind: '발생', on_date: '2026-06-01', hours: 4 },
    { person_name: '가', kind: '사용', on_date: '2026-06-10', hours: 6 },
    { person_name: '나', kind: '발생', on_date: '2026-01-01', hours: 4 },
    { person_name: '나', kind: '사용', on_date: '2026-02-01', hours: 8 },
  ];
  const { people, totals } = computeLeave(rows, { now: new Date('2026-07-01T00:00:00Z') });
  const a = people.find((p) => p.name === '가'), b = people.find((p) => p.name === '나');
  assert.equal(a.leftHours, 6);       // 8h grant from Jan expires Jul 10; use took 6 of it → 2 + 4 = 6
  assert.equal(a.soonHours, 2);
  assert.equal(a.nextExpiry, '2026-07-10');
  assert.equal(b.overHours, 4);
  assert.equal(totals.overPeople, 1);
  assert.equal(addMonths(new Date('2027-05-31Z'), -3).toISOString().slice(0, 10), '2027-02-28');
});

test('annual leave deadlines come from mixed text and map to stages', () => {
  assert.equal(lastDateIn('현재부터 ~ 2027.05.01.'), '2027-05-01');
  assert.equal(lastDateIn('없음'), null);
  assert.equal(annualStatus('2027-05-01', new Date('2026-12-03Z')).stage, 'm6');
  assert.equal(annualStatus('2027-02-20', new Date('2026-12-03Z')).stage, 'm3');
  assert.equal(annualStatus('2026-01-01', new Date('2026-12-03Z')).stage, 'expired');
  assert.equal(annualStatus(null).stage, 'none');
});

test('expense validation requires a purpose and real values', () => {
  assert.ok(validateExpense({ date: '2026-02-30', amount: '1,000', purpose: 'x' }).issues.length);
  assert.ok(validateExpense({ date: '2026-03-01', amount: '0', purpose: 'x' }).issues.length);
  assert.ok(validateExpense({ date: '2026-03-01', amount: '1000', purpose: ' ' }).issues.length);
  assert.ok(validateExpense({ date: '2026-03-01', amount: '1000', purpose: 'x', card: '12' }).issues.length);
  const ok = validateExpense({ date: '2026-03-01', amount: '12,300', purpose: ' 점심 ', card: '1234', account: '식비' });
  assert.deepEqual(ok.issues, []);
  assert.equal(ok.row.amount, 12300);
  assert.equal(ok.row.purpose, '점심');
});

test('receipt text parsing ignores change and VAT lines; vision reader needs a key', async () => {
  const parsed = parseReceiptText('테스트식당\n2026-03-04 12:30\n받은금액 20,000\n거스름돈 7,700\n합계 12,300\n1234-****-****-5678');
  assert.equal(parsed.amount, 12300);
  assert.equal(parsed.date, '2026-03-04');
  assert.equal(parsed.card, '5678');
  await assert.rejects(readReceipt({ base64: 'AAAA', mimeType: 'image/png' }, { env: {} }), { code: 'NOT_CONFIGURED' });
  const out = await readReceipt({ base64: 'AAAA', mimeType: 'image/png' }, { env: { RECEIPT_OCR_API_KEY: 'k' },
    fetchImpl: async (url, init) => { assert.match(init.headers.authorization, /Bearer k/); return { ok: true, json: async () => ({ choices: [{ message: { content: '{"isReceipt":true,"date":"2026-03-04","store":"가게","amount":"5000","card":"1111","confidence":"high"}' } }] }) }; } });
  assert.deepEqual(out, { date: '2026-03-04', store: '가게', amount: 5000, card: '1111', confidence: 'high' });
});

test('qualification extraction skips table-of-contents lines and ranks numeric conditions', () => {
  const out = extractQualifications('○ 참가자격 ········ 3\n○ 중소기업자 또는 소상공인일 것\n○ 최근 3년간 유사용역 실적이 2건 이상인 자');
  assert.equal(out[0].numeric, true);
  assert.ok(out.every((q) => !q.text.includes('···')));
  assert.equal(out.length, 2);
});

test('proposal deck is a well-formed OOXML package with escaped text', () => {
  const spec = extractSpec({ text: '과업 범위: 행사 <운영> & 홍보\n평가항목 및 배점 30점', forms: [{ title: '서식 1' }] });
  const slides = buildOutline({ bidName: '테스트 & 사업', spec, staff: [{ name: '가상 인력', department: '팀' }], performance: [{ title: '가상 실적', year: '2025' }] });
  assert.equal(slides[0].type, 'cover');
  assert.ok(slides.some((s) => s.bullets.some((b) => b.startsWith('[작성 필요]'))), 'unknown content is flagged, not invented');
  const files = unzipSync(buildPptx(slides, 'forest'));
  assert.ok(files['ppt/presentation.xml'] && files['[Content_Types].xml']);
  for (const [name, data] of Object.entries(files)) {
    let errors = 0;
    new DOMParser({ onError: () => { errors++; } }).parseFromString(strFromU8(data), 'application/xml');
    assert.equal(errors, 0, `${name} is well-formed`);
  }
  assert.ok(strFromU8(files['ppt/slides/slide1.xml']).includes('테스트 &amp; 사업'));
  assert.equal(Object.keys(files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).length, slides.length);
});

test('work handlers enforce manage-only writes and report missing connection', async () => {
  const db = { from() { throw new Error('should not reach the database'); } };
  const member = { db, manage: false };
  for (const area of ['bids', 'documents', 'leave'])
    await assert.rejects(handleWork({ area, method: 'POST', body: { action: 'delete', id: 'x' }, ctx: member }), { status: 403 });
  await assert.rejects(handleWork({ area: 'nope', method: 'GET', ctx: member }), WorkError);
  const q = await handleWork({ area: 'bids', method: 'POST', body: { action: 'qualify', text: '○ 최근 3년간 유사용역 실적이 2건 이상인 자' }, ctx: member });
  assert.equal(q.qualifications.length, 1);
  const manager = { db: { from: () => ({ select: () => ({ maybeSingle: async () => ({ data: null }) }) }) }, manage: true };
  await assert.rejects(handleWork({ area: 'bids', method: 'POST', body: { action: 'collect' }, ctx: manager, deps: { env: {} } }), { status: 412 });
  await assert.rejects(handleWork({ area: 'documents', method: 'POST', body: { name: 'x', file_url: 'javascript:alert(1)' }, ctx: manager }), { status: 400 });
});

test('collectBids explains data.go.kr key errors instead of silently returning 0', async () => {
  const xml = '<OpenAPI_ServiceResponse><cmmMsgHeader><errMsg>SERVICE ERROR</errMsg><returnAuthMsg>SERVICE_KEY_IS_NOT_REGISTERED_ERROR</returnAuthMsg><returnReasonCode>30</returnReasonCode></cmmMsgHeader></OpenAPI_ServiceResponse>';
  const xmlFetch = async () => ({ ok: true, status: 200, text: async () => xml });
  const r1 = await collectBids({ key: 'K', keywords: ['행사'], excludes: [], fetchImpl: xmlFetch });
  assert.equal(r1.fetched, 0);
  assert.equal(r1.errors.length, 3);
  assert.ok(r1.errors.every((e) => e.includes('인증키가 등록되지 않았습니다')));

  const unauth = async () => ({ ok: false, status: 401, text: async () => 'Unauthorized' });
  assert.ok((await collectBids({ key: 'K', keywords: ['행사'], excludes: [], fetchImpl: unauth })).errors[0].includes('인증키가 맞지 않습니다'));

  const emptyOk = async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ response: { header: { resultCode: '00' }, body: { totalCount: 0, items: '' } } }) });
  const r3 = await collectBids({ key: 'K', keywords: ['행사'], excludes: [], fetchImpl: emptyOk });
  assert.equal(r3.errors.length, 1);
  assert.match(r3.errors[0], /0건입니다/);

  const noData = async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ response: { header: { resultCode: '03', resultMsg: 'NODATA_ERROR' } } }) });
  const r4 = await collectBids({ key: 'K', keywords: ['행사'], excludes: [], fetchImpl: noData });
  assert.equal(r4.errors.length, 1, 'NODATA is not an error per operation, only the overall 0건 warning');
});

test('collectBids splits long periods into short windows and reports the current service error', async () => {
  const ranges = [];
  const fetchImpl = async (url) => {
    const q = new URL(url).searchParams; ranges.push([q.get('inqryBgnDt'), q.get('inqryEndDt')]);
    if (url.includes('/ad/')) return { ok: true, status: 200, text: async () => JSON.stringify({ response: { header: { resultCode: '00' }, body: { totalCount: 0, items: [] } } }) };
    throw new Error('old base should not be called');
  };
  await collectBids({ key: 'K', keywords: ['행사'], excludes: [], lookbackDays: 7, now: new Date('2026-12-14T03:00Z'), fetchImpl });
  const svc = ranges.length / 3;
  assert.equal(svc, 4, '7 days → 2-day windows');
  const dfmt = (s) => new Date(`${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T${s.slice(8, 10)}:${s.slice(10, 12)}Z`).getTime();
  assert.ok(ranges.every(([a, b]) => dfmt(b) - dfmt(a) <= 2 * 86400_000));

  const err = (msg) => ({ ok: true, status: 200, text: async () => JSON.stringify({ OpenAPI_ServiceResponse: { cmmMsgHeader: { returnAuthMsg: msg } } }) });
  const mixed = async (url) => (url.includes('/ad/') ? err('SERVICE_KEY_IS_NOT_REGISTERED_ERROR') : err('NO_OPENAPI_SERVICE_ERROR'));
  const r = await collectBids({ key: 'K', keywords: ['행사'], excludes: [], fetchImpl: mixed });
  assert.ok(r.errors.every((e) => e.includes('인증키가 등록되지 않았습니다')), 'first (current) base error wins');
});
