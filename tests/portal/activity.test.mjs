import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { activityQuery, activityRow, logActivity } from '../../lib/activity.mjs';
import { rfpActivity } from '../../modules/rfp/handler.js';

test('activityRow keeps only safe fields', () => {
  assert.equal(activityRow({ action: 'DROP table' }), null);
  const row = activityRow({ action: 'rfp.fill', label: 'x'.repeat(300), fileName: 'a.hwpx', format: 'exe', detail: [1] });
  assert.equal(row.label.length, 200);
  assert.equal(row.format, null);
  assert.deepEqual(row.detail, {});
});

test('logActivity never throws', async () => {
  await logActivity(null, { action: 'rfp.fill' });
  await logActivity({ from: () => ({ insert: async () => ({}) }) }, null);
  assert.equal(activityRow(null), null);
  await logActivity({ from: () => ({ insert: async () => { throw new Error('down'); } }) }, { action: 'rfp.fill', label: 'x' });
});

test('activityQuery limits non-owners to their own rows', () => {
  const now = Date.parse('2026-12-03T00:00:00Z');
  assert.deepEqual(activityQuery({ scope: 'all', user: 'b@x.kr' }, { email: 'a@x.kr', owner: false, now }),
    { scope: 'me', user: 'a@x.kr', since: null, downloads: false, category: null, before: null });
  const q = activityQuery({ scope: 'all', user: 'B@x.kr', days: '7', type: 'certificate', before: '42' }, { email: 'o@x.kr', owner: true, now });
  assert.equal(q.user, 'b@x.kr');
  assert.equal(q.since, '2026-11-26T00:00:00.000Z');
  assert.equal(q.category, 'certificate');
  assert.equal(q.before, '42');
  assert.equal(activityQuery({ scope: 'all', user: 'x; drop', before: '1 or 1', days: '5', type: 'download' }, { owner: true }).user, null);
  assert.equal(activityQuery({ type: 'download', before: '-1' }, { email: 'a@x.kr' }).before, null);
});

test('rfpActivity records the chosen format and counts only', () => {
  const form = new FormData();
  form.set('staffIds', '["s1","s2"]'); form.set('performanceIds', '["p1"]'); form.set('format', 'pdf');
  const entry = rfpActivity('fill', form, { dataBase64: 'AA==', fileName: '서식_작성.hwpx', report: { filledCells: 9 } });
  assert.equal(entry.format, 'pdf');
  assert.equal(entry.fileName, '서식_작성.pdf');
  assert.deepEqual(entry.detail, { staff: 2, performance: 1, cells: 9 });
  assert.equal(rfpActivity('fill', form, { dataBase64: null }), null, '미리보기·차단은 남기지 않는다');
  form.set('format', 'hwpx');
  assert.equal(rfpActivity('fill', form, { dataBase64: 'AA==', fileName: 'a.hwpx' }).format, 'hwpx');
});

test('p2_activity_log: users see their own rows, Owner sees everyone, nobody edits', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`create schema p2_private; create role authenticated; create role anon;
    create table public.p2_people (name text, email text);
    insert into public.p2_people values ('합성일', 'a@x.kr');
    create function p2_private.verified_email() returns text language sql stable as \$\$ select current_setting('t.email', true) \$\$;
    create function p2_private.access_level() returns text language sql stable as \$\$ select current_setting('t.level', true) \$\$;
    create function p2_private.is_active() returns boolean language sql stable as \$\$ select coalesce(current_setting('t.level', true) in ('owner','editor_all','editor','member'), false) \$\$;
    grant usage on schema p2_private to authenticated; grant usage on schema public to authenticated;
    grant select on public.p2_people to authenticated;`);
  await db.exec(await readFile(new URL('../../supabase/migrations/20261203044222_p2_activity_log.sql', import.meta.url), 'utf8'));
  const as = async (email, level, sql, params) => {
    await db.exec(`reset role; select set_config('t.email', '${email}', false), set_config('t.level', '${level}', false); set role authenticated;`);
    try { return await db.query(sql, params); } finally { await db.exec('reset role'); }
  };
  const add = "insert into public.p2_activity_log (action, label, format) values ('rfp.fill', '합성 기록', 'hwpx')";
  await as('a@x.kr', 'member', add);
  await as('b@x.kr', 'editor', add);
  await as('b@x.kr', 'editor', "insert into public.p2_activity_log (action, label) values ('workbook.apply', '반영')");
  await assert.rejects(as('c@x.kr', 'none', add), '비활성 사용자는 기록할 수 없다');
  await assert.rejects(as('a@x.kr', 'member', "insert into public.p2_activity_log (user_email, action, label) values ('b@x.kr', 'rfp.fill', '남의 이름')"));
  assert.equal((await as('a@x.kr', 'member', 'select * from public.p2_activity_log')).rows.length, 1);
  assert.equal((await as('o@x.kr', 'owner', 'select * from public.p2_activity_log')).rows.length, 3);
  await assert.rejects(as('o@x.kr', 'owner', "update public.p2_activity_log set label = 'x'"));
  await assert.rejects(as('o@x.kr', 'owner', 'delete from public.p2_activity_log'));
  const users = (await as('o@x.kr', 'owner', 'select public.p2_activity_users() as u')).rows[0].u;
  assert.deepEqual(users.map(u => [u.email, u.name, u.count, u.downloads]).sort(), [['a@x.kr', '합성일', 1, 1], ['b@x.kr', null, 2, 1]]);
  assert.equal((await as('a@x.kr', 'member', 'select public.p2_activity_users() as u')).rows[0].u.length, 1);
});
