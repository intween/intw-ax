import test from 'node:test';
import assert from 'node:assert/strict';
import { certificateMessage, fillMail, koreanDate, mailTemplates, maxBody, templatesFor } from '../../lib/certificate-mail.mjs';
import { displayPatch, readDisplay } from '../../lib/display-settings.mjs';

test('메일 템플릿: 받는 사람마다 {이름}·{서류}·{용도}·{발급일}이 바뀌고, 빈 값은 자연스러운 말로 채운다', () => {
  for (const t of mailTemplates) {
    assert.ok(t.subject.length <= 150 && t.body.length <= maxBody && !/[\r\n]/.test(t.subject), t.id);
    assert.ok(t.body.includes('{이름}'), `${t.id}: 이름이 들어간다`);
  }
  const m = certificateMessage(mailTemplates.find(t => t.id === 'submit'), { 이름: '합성 하나', 서류: '재직증명서', 용도: '합성은행', 발급일: koreanDate('2026-12-03') });
  assert.equal(m.subject, '[인트윈] 합성은행 제출용 재직증명서');
  assert.match(m.text, /^안녕하세요, 합성 하나님\./);
  assert.ok(!/\{[^}]+\}/.test(m.text), '남은 자리표시 없음');
  assert.equal(fillMail('{이름}님 {용도}', {}), '담당자님 제출처');
  assert.equal(koreanDate('2026-12-03'), '2026. 12. 03.');
  assert.ok(!templatesFor('재직증명서').some(t => t.id === 'retired'));
  assert.ok(templatesFor('경력증명서').some(t => t.id === 'retired'));
});

test('표시 설정: 읽지 못하면 모두 보이고, 불리언 값만 바꾼다', async () => {
  const db = row => ({ from: () => ({ select: () => ({ maybeSingle: async () => row }) }) });
  assert.deepEqual(await readDisplay(db({ data: { show_certificate_history: false, show_activity: true }, error: null })), { certificateHistory: false, activity: true });
  assert.deepEqual(await readDisplay(db({ data: null, error: { message: 'x' } })), { certificateHistory: true, activity: true });
  assert.deepEqual(await readDisplay(null), { certificateHistory: true, activity: true });
  assert.deepEqual(displayPatch({ activity: false, certificateHistory: 'no', other: true }), { show_activity: false });
  assert.equal(displayPatch({}), null);
});
