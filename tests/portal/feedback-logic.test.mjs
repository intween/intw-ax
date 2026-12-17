import test from 'node:test';
import assert from 'node:assert/strict';
import { autoStatus, autoBusy, pageLabel, AUTO_STATUS, KEY_FIELDS } from '../../lib/feedback.mjs';

test('자동 개선 상태: 5분 넘게 멈춘 작업은 stalled', () => {
  const now = Date.parse('2026-12-17T10:00:00Z');
  assert.equal(autoStatus({ claude_status: 'running', claude_updated_at: '2026-12-17T09:58:00Z' }, now), 'running');
  assert.equal(autoStatus({ claude_status: 'running', claude_updated_at: '2026-12-17T09:50:00Z' }, now), 'stalled');
  assert.equal(autoStatus({ claude_status: 'pr_open' }, now), 'pr_open');
  assert.equal(autoBusy('answered'), true);
  assert.equal(autoBusy('stalled'), false);
});

test('직원 화면 문구에는 Claude 낱말이 없다', () => {
  for (const item of Object.values(AUTO_STATUS)) assert.doesNotMatch(item.user, /claude/i);
});

test('화면 이름은 주소 + 제목, 200자 이내', () => {
  assert.equal(pageLabel('/people/org', '', '  조직도 '), '/people/org · 조직도');
  assert.equal(pageLabel('/rfp', '?tool=fill', ''), '/rfp?tool=fill');
  assert.ok(pageLabel('/x', '', 'a'.repeat(500)).length <= 200);
});

test('연동 키: 비밀 키는 Anthropic·GitHub 토큰 둘뿐', () => {
  assert.deepEqual(KEY_FIELDS.filter(f => f.secret).map(f => f.name), ['anthropic_api_key', 'github_token']);
});
