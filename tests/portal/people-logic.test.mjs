import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanCard } from '../../lib/access-cards.mjs';
import { personHref, cleanCareer, cleanPatch, filterPeople, moveCard, movesBetween, optionsOf, renameColumn, removeColumn, profileSections, toColumns, UNASSIGNED, MASKED_RRN } from '../../lib/people.mjs';
import { isJpeg, photoName } from '../../lib/people-photo.mjs';

const rows = [
  { employee_id: 'T-1', name: '가나다', department: '기획실', position: '매니저', work_type: '상근', employment_status: '재직', email: 'a@example.test', sort_order: 1 },
  { employee_id: 'T-2', name: '라마바', department: '기획실', position: '대리', work_type: '비상근', employment_status: '재직', email: 'b@example.test', sort_order: 0 },
  { employee_id: 'T-3', name: '사아자', department: '개발팀', position: '사원', work_type: '상근', employment_status: '퇴사', email: null },
  { employee_id: 'T-4', name: '차카타', department: null, position: null, work_type: '상근', employment_status: '재직' },
];

test('filterPeople: 검색어·부서·직위·상태·근무형태를 함께 적용', () => {
  assert.equal(filterPeople(rows, { q: '라마' }).length, 1);
  assert.equal(filterPeople(rows, { q: 'A@EXAMPLE' }).length, 1);
  assert.equal(filterPeople(rows, { department: '기획실', workType: '상근' })[0].employee_id, 'T-1');
  assert.equal(filterPeople(rows, { status: '퇴사' })[0].employee_id, 'T-3');
  assert.equal(filterPeople(rows, { department: UNASSIGNED })[0].employee_id, 'T-4');
  assert.deepEqual(optionsOf(rows, 'department'), ['개발팀', '기획실', UNASSIGNED].sort((a, b) => a.localeCompare(b, 'ko')));
  assert.equal(filterPeople(rows, {}).length, 4);
});

test('toColumns/moveCard/movesBetween: 부서 이동·순서 변경은 바뀐 사람만 저장 목록에 담는다', () => {
  const before = toColumns(rows.filter((r) => r.employment_status === '재직'));
  assert.deepEqual(before.map((c) => c.department), ['기획실', UNASSIGNED]);
  assert.deepEqual(before[0].people.map((p) => p.employee_id), ['T-2', 'T-1']); // sort_order 0,1
  // 같은 칸에서 순서 바꿈
  const swapped = moveCard(before, 'T-1', '기획실', 0);
  assert.deepEqual(movesBetween(before, swapped).map((m) => m.employee_id).sort(), ['T-1', 'T-2']);
  // 다른 칸으로 이동
  const moved = moveCard(before, 'T-4', '기획실', 1);
  assert.deepEqual(moved[0].people.map((p) => p.employee_id), ['T-2', 'T-4', 'T-1']);
  const moves = movesBetween(before, moved);
  assert.deepEqual(moves.find((m) => m.employee_id === 'T-4'), { employee_id: 'T-4', department: '기획실', sort_order: 1 });
  assert.equal(moves.find((m) => m.employee_id === 'T-2').sort_order, 0); // 바뀐 칸은 전체를 다시 번호 매김
  // 변화 없음·없는 사람·없는 칸
  assert.deepEqual(movesBetween(before, before), []);
  assert.equal(moveCard(before, 'NOPE', '기획실', 0), before);
  assert.equal(moveCard(before, 'T-1', '없는부서', 0), before);
  // 미지정 칸으로 이동하면 부서는 null
  const toNone = moveCard(before, 'T-1', UNASSIGNED, 0);
  assert.equal(movesBetween(before, toNone).find((m) => m.employee_id === 'T-1').department, null);
  // 빈 새 부서 칸에 놓기
  const withNew = toColumns(rows, ['신설팀']);
  const intoNew = moveCard(withNew, 'T-1', '신설팀', 0);
  assert.equal(movesBetween(withNew, intoNew).find((m) => m.employee_id === 'T-1').department, '신설팀');
});

test('photoName: DB 함수와 같은 규칙, JPEG 확인은 바이트로', () => {
  assert.match(photoName('T-1'), /^p_[0-9a-f]{32}\.jpg$/);
  assert.notEqual(photoName('T-1'), photoName('T-2'));
  assert.equal(isJpeg(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), true);
  assert.equal(isJpeg(new Uint8Array([0x89, 0x50, 0x4e, 0x47])), false);
  assert.equal(isJpeg(new Uint8Array([])), false);
});

test('profileSections: 값이 있는 항목만, 새 열(사번·출입번호)도 자동 표시', () => {
  const sections = profileSections({ department: '기획실', hired_on: null, email: 'a@example.test', person_key: 'INTW-0001', education_school: '합성대' });
  const keys = sections.flatMap((s) => s.items.map((i) => i.key));
  assert.ok(keys.includes('person_key') && keys.includes('education_school') && keys.includes('hired_on'));
  assert.ok(!keys.includes('address'));
  assert.equal(MASKED_RRN.includes('*'), true);
});

test('cleanPatch/cleanCareer: 허용 항목·길이·형식 검증', () => {
  assert.deepEqual(cleanPatch({ phone: ' 010 ', department: '해킹' }, ['phone']), { patch: { phone: '010' } });
  assert.ok(cleanPatch({ phone: 5 }, ['phone']).error);
  assert.ok(cleanPatch({}, ['phone']).error);
  assert.ok(cleanPatch({ phone: 'x'.repeat(50) }, ['phone'], { phone: 40 }).error);
  assert.deepEqual(cleanPatch({ phone: '  ' }, ['phone']), { patch: { phone: null } });
  assert.equal(cleanCareer({ kind: '자격', title: '합성 자격' }).row.organization, null);
  assert.ok(cleanCareer({ kind: '해킹', title: 'x' }).error);
  assert.ok(cleanCareer({ kind: '경력', title: ' ' }).error);
  assert.ok(cleanCareer({ kind: '경력', title: 'x', note: 'y'.repeat(501) }).error);
});

import { attempt, fitDimensions, MAX_SIDE } from '../../lib/image-resize.js';

test('image-resize: 긴 변 제한과 단계별 축소', () => {
  assert.deepEqual(fitDimensions(4000, 2000), { width: MAX_SIDE, height: MAX_SIDE / 2 });
  assert.deepEqual(fitDimensions(300, 200), { width: 300, height: 200 });
  assert.deepEqual(fitDimensions(1, 5000), { width: 1, height: MAX_SIDE });
  assert.equal(attempt(0).scale, 1);
  assert.ok(attempt(1).quality < attempt(0).quality);
  assert.ok(attempt(5).scale < 1 && attempt(5).quality === attempt(0).quality);
});

test('movesBetween: 끝에 놓아도 칸 전체 번호가 저장되어 새로고침 뒤 순서가 같다', () => {
  const cols = toColumns([{ employee_id: 'a', name: '가', department: 'X' }, { employee_id: 'b', name: '나', department: 'X' }, { employee_id: 'c', name: '다', department: 'Y' }]);
  const after = moveCard(cols, 'c', 'X', 2);
  const saved = movesBetween(cols, after);
  assert.deepEqual(saved.filter((m) => m.department === 'X').map((m) => [m.employee_id, m.sort_order]), [['a', 0], ['b', 1], ['c', 2]]);
});

test('personHref: 사번이 있으면 사번, 없으면 관리번호', () => {
  assert.equal(personHref({ person_key: 'INTW-0012', employee_id: 'X 1' }), '/people/INTW-0012');
  assert.equal(personHref({ employee_id: 'R001' }), '/people/R001');
  assert.equal(personHref({ employee_id: 'A/B' }), '/people/A%2FB');
});

test('cleanCard: 4자리 번호·필수 이름·길이 검증', () => {
  assert.equal(cleanCard({ access_no: '0007', holder_name: '가나다', registered: true }).row.registered, true);
  assert.ok(cleanCard({ access_no: '7', holder_name: 'x' }).error);
  assert.ok(cleanCard({ access_no: '0007', holder_name: ' ' }).error);
  assert.ok(cleanCard({ access_no: '0007', holder_name: 'x', note: 'n'.repeat(400) }).error);
  assert.equal(cleanCard({ access_no: '0007', holder_name: 'x', employee_id: '' }).row.employee_id, null);
});

import { canEditPerson, isSelf, normalizeEmail } from '../../lib/people-api.mjs';
test('이메일 정규화와 본인 판정(메인·서브 모두)', () => {
  assert.equal(normalizeEmail('  Main@Example.TEST '), 'main@example.test');
  for (const bad of ['', 'abc', 'a@b', 'a b@c.d', null, 5, `${'a'.repeat(250)}@x.yz`]) assert.equal(normalizeEmail(bad), null);
  const emails = [{ email: 'main@example.test', is_primary: true }, { email: 'sub@example.test', is_primary: false }];
  assert.equal(isSelf(emails, 'sub@example.test'), true);
  assert.equal(isSelf(emails, 'other@example.test'), false);
  assert.equal(isSelf(emails, undefined), false);
  assert.equal(canEditPerson(emails, 'sub@example.test', false), true);
  assert.equal(canEditPerson(emails, 'other@example.test', false), false);
  assert.equal(canEditPerson([], 'x@example.test', true), true);
});

test('renameColumn/removeColumn: 부서 이름 바꾸기·합치기·삭제는 그 부서 사람 모두의 저장 목록이 된다', () => {
  const before = toColumns(rows.filter((r) => r.employment_status === '재직'));
  const renamed = renameColumn(before, '기획실', '경영기획실');
  assert.deepEqual(renamed.map((c) => c.department), ['경영기획실', UNASSIGNED]);
  assert.deepEqual(movesBetween(before, renamed).map((m) => [m.employee_id, m.department]), [['T-2', '경영기획실'], ['T-1', '경영기획실']]);
  // 같은 이름·빈 이름·미지정 칸은 그대로
  assert.equal(renameColumn(before, '기획실', '  '), before);
  assert.equal(renameColumn(before, UNASSIGNED, '새팀'), before);
  assert.equal(renameColumn(before, '기획실', UNASSIGNED), before);
  // 있는 부서 이름으로 바꾸면 합침
  const withNew = toColumns(rows.filter((r) => r.employment_status === '재직'), ['신설팀']);
  const merged = renameColumn(moveCard(withNew, 'T-4', '신설팀', 0), '신설팀', '기획실');
  assert.deepEqual(merged.find((c) => c.department === '기획실').people.map((p) => p.employee_id), ['T-2', 'T-1', 'T-4']);
  assert.equal(merged.some((c) => c.department === '신설팀'), false);
  // 삭제: 사람은 부서 미지정(null)으로
  const removed = removeColumn(before, '기획실');
  assert.deepEqual(removed.map((c) => c.department), [UNASSIGNED]);
  assert.deepEqual(movesBetween(before, removed).filter((m) => m.department === null).map((m) => m.employee_id).sort(), ['T-1', 'T-2', 'T-4']);
  // 빈 부서 삭제는 칸만 없앰, 미지정 칸은 삭제 안 됨
  assert.deepEqual(removeColumn(withNew, '신설팀').map((c) => c.department), ['기획실', UNASSIGNED]);
  assert.equal(removeColumn(before, UNASSIGNED), before);
});
