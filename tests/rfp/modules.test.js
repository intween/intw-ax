// 합성 입력만 사용한다. 실제 문서·인물·연락처 없음.
import test from 'node:test';
import assert from 'node:assert/strict';
import { strFromU8 } from 'fflate';
import { archive, table, cell } from '../../modules/rfp/fixtures.js';
import { readHwpxArchive } from '../../modules/rfp/hwpx.js';
import { compareTexts } from '../../modules/rfp/compare.js';
import { evaluateDocuments, docStatus, parseDate } from '../../modules/rfp/documents.js';
import { decideField, matchPerformances, careerMonths, extractCareerRequirement, recommendPeople, normTitle } from '../../modules/rfp/recommend.js';
import { buildPerson, buildRrn, renderCertificate, spaceOut } from '../../modules/rfp/certificate.js';
import { aiStatus, buildRuleBasedOrg, recommendOrgWithAI } from '../../modules/rfp/ai.js';
import { requireRfpAccess, registerRfpAuth, resetRfpAuth } from '../../modules/rfp/guard.js';
import { comparisonPdf } from '../../modules/rfp/comparePdf.js';
import { hwpxToText, pdfToText, extractText, detectKind } from '../../modules/rfp/text.js';
import { actions } from '../../modules/rfp/service.js';

const docx = (...lines) => archive([`</hp:run></hp:p>${lines.map(l => `<hp:p id="2"><hp:run><hp:t>${l}</hp:t></hp:run></hp:p>`).join('')}<hp:p id="9"><hp:run>`]);

test('compare: 줄 단위 추가/삭제와 우선 키워드 정렬', () => {
  const r = compareTexts('a.pdf', '사업 개요\n제출 기한 5월 1일\n일반 문장', 'b.pdf', '사업 개요\n제출 기한 6월 1일\n일반 문장\n새 일반 문장');
  assert.equal(r.added, 2); assert.equal(r.removed, 1);
  assert.equal(r.newLines[0], '제출 기한 6월 1일'); assert.equal(r.change, Math.round(100 * 3 / 7));
  assert.throws(() => compareTexts('a', '  ', 'b', 'x'), /읽지 못/);
});
test('documents: 시트의 굳은 D-day 대신 만료일에서 재계산', () => {
  const today = new Date('2026-12-02T03:00:00Z');
  const items = evaluateDocuments([
    { name: '만료됨', expiryDate: '2026-12-01', note: '확인필요' }, { name: '임박', expiryDate: '2027.01.15' },
    { name: '정상', expiryDate: '2028-01-01' }, { name: '기한없음' }, { name: '' }, { name: '잘못된 날짜', expiryDate: '2026-13-40' },
  ], today);
  const by = Object.fromEntries(items.map(i => [i.name, i]));
  assert.equal(by['만료됨'].status, 'expired'); assert.equal(by['만료됨'].dday, -1); assert.equal(by['만료됨'].needsCheck, true);
  assert.equal(by['임박'].status, 'imminent'); assert.equal(by['정상'].status, 'normal');
  assert.equal(by['기한없음'].status, 'none'); assert.equal(by['잘못된 날짜'].status, 'none'); assert.equal(items.length, 5);
  assert.equal(items[0].name, '만료됨'); assert.equal(docStatus(60), 'imminent'); assert.equal(docStatus(61), 'normal'); assert.equal(parseDate('x'), null);
});
test('recommend: 분야 판정·제목 유사도·발주처 가산·중복 제거', () => {
  assert.equal(decideField('창업기업 투자연계 사업').field, '스타트업 지원');
  assert.equal(normTitle('2025년 제3회 합성 박람회 운영 용역'), '합성박람회');
  const perfs = [
    { id: 'p1', taskName: '2024 합성 창업 투자연계 프로그램', client: '(재)합성원', year: 2025, field: '스타트업 지원' },
    { id: 'p2', taskName: '2024 합성 창업 투자연계 프로그램', client: '(재)합성원', year: 2025, field: '스타트업 지원' },
    { id: 'p3', taskName: '무관한 도로 포장 공사', client: 'x', year: 2020, field: '' },
  ];
  const r = matchPerformances({ name: '창업기업 투자연계 활성화 용역', noticeOrg: '합성원' }, perfs, { now: new Date('2026-06-01') });
  assert.equal(r.matches.length, 1); assert.equal(r.matches[0].sameField, true); assert.equal(r.matches[0].sameOrg, true); assert.ok(r.matches[0].hits.length);
});
test('recommend: 경력 파싱·요구 경력·미확인 경력은 충족 아님·맨 뒤', () => {
  assert.equal(careerMonths('5년 4개월'), 64); assert.equal(careerMonths('126년 8개월'), null); assert.equal(careerMonths('없음'), null);
  assert.deepEqual(extractCareerRequirement('책임자는 경력 5년 이상인 자'), { years: 5, text: '경력 5년 이상' });
  const { people, requirement } = recommendPeople('실무경력 5년 이상', [
    { id: 1, name: '합성A', career: '3년' }, { id: 2, name: '합성B', career: '8년 1개월' }, { id: 3, name: '합성C' }, { id: 4, name: '합성D', career: '9년', employed: false },
  ]);
  assert.equal(requirement.years, 5); assert.deepEqual(people.map(p => p.name), ['합성B', '합성A', '합성C']);
  assert.deepEqual(people.map(p => p.meets), [true, false, false]);
});
test('org: 규칙 기반 초안은 후보만 사용하고 미확인 경력은 제외 안내', () => {
  const org = buildRuleBasedOrg([{ id: 1, name: '합성A', months: 150 }, { id: 2, name: '합성B', months: 90 }, { id: 3, name: '합성C', months: 12 }, { id: 4, name: '합성D', months: null }], { years: 5 });
  assert.deepEqual(org.roles.map(r => r.role), ['총괄 책임자', '사업 관리자', '실무 담당자']);
  assert.equal(org.roles[1].reportsTo, '합성A'); assert.match(org.roles[2].reason, /미달/); assert.match(org.notes[0], /1명/); assert.equal(org.source, 'rule');
});
test('ai: 기본 비활성이며 네트워크를 호출하지 않는다', async () => {
  assert.equal(aiStatus({}).enabled, false);
  let called = false;
  await assert.rejects(recommendOrgWithAI({ rfpText: 'x', candidates: [] }, { env: {}, fetchImpl: () => { called = true; } }), e => e.code === 'AI_DISABLED');
  assert.equal(called, false);
  const env = { RFP_AI_ENABLED: 'true', RFP_AI_ENDPOINT: 'https://ai.invalid/x', RFP_AI_API_KEY: 'k' };
  const r = await recommendOrgWithAI({ rfpText: 'x', candidates: [{ id: 'u1', name: '합성A', months: 80 }] }, { env, fetchImpl: async () => ({ ok: true, json: async () => ({ text: JSON.stringify({ roles: [{ id: 0, role: '총괄' }, { id: 0, role: '중복' }, { id: 7, role: '없는 후보' }] }) }) }) });
  assert.deepEqual(r.roles.map(x => x.name), ['합성A']);
});
test('guard: 인증 연결 전 기본 차단, 연결 후 Owner/Editor만 허용', async () => {
  resetRfpAuth(); assert.equal((await requireRfpAccess({})).code, 'AUTH_NOT_CONNECTED');
  registerRfpAuth(async r => r.who ?? null);
  assert.equal((await requireRfpAccess({})).status, 401);
  assert.equal((await requireRfpAccess({ who: { userId: 'u', role: 'member', approved: true } })).status, 403);
  assert.equal((await requireRfpAccess({ who: { userId: 'u', role: 'editor', approved: false } })).status, 401);
  assert.equal((await requireRfpAccess({ who: { userId: 'u', role: 'editor', approved: true } })).ok, true);
  registerRfpAuth(async () => { throw new Error('x'); }); assert.equal((await requireRfpAccess({})).status, 401);
  resetRfpAuth();
});
test('certificate: 샘플 문자열만 치환하고 구조·다른 문구 보존, 주민번호는 마스킹 형식', () => {
  const warn = []; assert.equal(buildRrn('1990-03-04', '여', warn), '900304-2******'); assert.equal(buildRrn('030405', '남', warn), '030405-3******');
  assert.equal(buildRrn('1990-03-04', '', warn), '900304-*******'.replace('*******', '*******')); assert.ok(warn.length === 1);
  assert.equal(buildRrn('??', '남', []), ''); assert.equal(spaceOut('홍 길동'), '홍 길 동');
  const tpl = archive([`</hp:run></hp:p><hp:p id="3"><hp:run><hp:t>샘플성명</hp:t></hp:run></hp:p><hp:p id="4"><hp:run><hp:t>샘플소속</hp:t></hp:run></hp:p><hp:p id="5"><hp:run><hp:t>유지되는 문구 &amp; 기호</hp:t></hp:run></hp:p><hp:p id="9"><hp:run>`]);
  const person = buildPerson({ name: '합성 인력', dept: '합성<부서>', title: '합성직위', joinDate: '2024.1.2', birthDate: '1990-03-04', gender: '남' }, new Date('2026-12-02T00:00:00Z'));
  assert.equal(person.period, '2024년 1월 2일 ~ 2026년 현재'); assert.equal(person.issuedText, '2026년 12월 02일'); assert.equal(person.rrn, '900304-1******');
  const out = renderCertificate(tpl, { name: '샘플성명', dept: '샘플소속', rrn: '없는문구' }, person, { fileName: '양식.hwpx' });
  const xml = strFromU8(readHwpxArchive(out.bytes).files.get('Contents/section0.xml'));
  assert.match(xml, /합 성 인 력/); assert.match(xml, /합성&lt;부서&gt;/); assert.match(xml, /유지되는 문구 &amp; 기호/); assert.doesNotMatch(xml, /샘플/);
  assert.equal(out.replaced, 2); assert.match(out.fileName, /^재직증명서_합성인력_20261202\.hwpx$/);
  assert.throws(() => renderCertificate(tpl, { name: '존재하지 않음' }, person), /찾지 못/); assert.throws(() => renderCertificate(tpl, {}, person), /하나 이상/);
  assert.throws(() => buildPerson({ name: ' ' }), /이름/);
});
test('text: HWPX 본문 추출, PDF 왕복, HWP 바이너리·확장자 위장 거부', async () => {
  const hw = docx('첫 줄', '둘째 줄');
  assert.match(hwpxToText(hw), /첫 줄\n둘째 줄/);
  const report = { before: '기존.pdf', after: '개정.pdf', change: 40, added: 2, removed: 1, newLines: ['제출 기한은 6월 1일이다', '신규 요구사항 문장'], oldLines: ['제출 기한은 5월 1일이다'] };
  const pdf = await comparisonPdf(report);
  assert.equal(strFromU8(pdf.subarray(0, 5)), '%PDF-');
  const text = await pdfToText(pdf); assert.match(text, /제안요청서 개정 비교/); assert.match(text, /변경률 40%/);
  assert.match(text, /6월 1일/);
  assert.equal((await extractText('a.pdf', pdf)).kind, 'pdf');
  await assert.rejects(extractText('a.hwp', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0])), /HWPX 또는 PDF/);
  await assert.rejects(extractText('a.pdf', hw), /일치하지/); await assert.rejects(extractText('a.txt', hw), /지원/);
  assert.equal(detectKind('a.hwpx', hw), 'hwpx');
});
test('service: 업로드 → 분석 → 채우기 → 검증 실패 시 다운로드 차단, 비교 end-to-end', async () => {
  const file = (bytes, name) => new File([bytes], name);
  const src = archive([table([['연번', '성명', '직위'], [null, null, null]])]);
  const form = new FormData(); form.set('file', file(src, '서식.hwpx'));
  const a = await actions.analyze(form); assert.equal(a.analysis.tables[0].kind, 'staff');
  const f2 = new FormData(); f2.set('file', file(src, '서식.hwpx')); f2.set('staff', JSON.stringify([{ id: 's1', name: '합성 인력', position: '합성 직위' }]));
  const r = await actions.fill(f2); assert.equal(r.downloadBlocked, false); assert.ok(r.dataBase64);
  assert.match(strFromU8(readHwpxArchive(Buffer.from(r.dataBase64, 'base64')).files.get('Contents/section0.xml')), /합성 인력/);
  const f3 = new FormData(); f3.set('file', file(archive([table([['직위', '경력'], [null, null]])]), '서식.hwpx')); f3.set('staff', JSON.stringify([{ id: 's1', name: '합성', position: 'x' }]));
  const blocked = await actions.fill(f3); assert.equal(blocked.downloadBlocked, true); assert.equal(blocked.dataBase64, null);
  const f4 = new FormData(); f4.set('file', file(src, '서식.hwpx')); f4.set('preview', '1'); f4.set('staff', JSON.stringify([{ id: 's1', name: '합성' }]));
  assert.equal((await actions.fill(f4)).dataBase64, null);
  const c = new FormData(); c.set('before', file(docx('같은 줄', '삭제될 줄'), 'a.hwpx')); c.set('after', file(docx('같은 줄', '추가된 줄'), 'b.hwpx'));
  const cmp = await actions.compare(c); assert.deepEqual([cmp.added, cmp.removed], [1, 1]);
  const big = new FormData(); big.set('file', file(new Uint8Array(4 * 1024 * 1024 + 1), 'x.hwpx'));
  await assert.rejects(actions.analyze(big), /4MB/); await assert.rejects(actions.analyze(new FormData()), /파일이 필요/);
  assert.equal((await actions.documents({ items: [{ name: 'n', expiryDate: '2000-01-01' }] })).items[0].status, 'expired');
  await assert.rejects(actions.org({ text: 'x', staff: [] }), /필요/);
  assert.equal((await actions.org({ text: '경력 3년 이상', staff: [{ id: 1, name: '합성', career: '10년' }] })).source, 'rule');
});
