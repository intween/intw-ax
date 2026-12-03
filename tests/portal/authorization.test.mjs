import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const migration = await readFile(new URL('../../supabase/migrations/20261202093525_p2_portal.sql', import.meta.url), 'utf8');
const roleMigration = await readFile(new URL('../../supabase/migrations/20261203012606_p2_workspace_roles.sql', import.meta.url), 'utf8');
const identities = [
  { email: 'owner@example.test', role: 'owner' },
  { email: 'p2-synthetic-employee-001@intw.co.kr', role: 'editor' },
  { email: 'approved@example.test', role: 'pending' },
  { email: 'p2-synthetic-employee-001@intw.co.kr.example.test', role: 'pending' },
  { email: 'p2-synthetic-unverified@intw.co.kr', role: 'unverified', verified: false },
  { email: 'p2-synthetic-password@intw.co.kr', role: 'unverified', method: 'password' },
  { email: 'p2-synthetic-employee-002@intw.co.kr', role: 'editor' },
].map((identity, index) => ({
  ...identity,
  id: `00000000-0000-0000-0000-00000000000${index + 1}`,
  session: `10000000-0000-0000-0000-00000000000${index + 1}`,
}));

test('Google verification, tenancy, owner grants and atomic import at the database layer', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    grant usage on schema auth to authenticated, anon;
    create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, banned_until timestamptz);
    create table auth.sessions (id uuid primary key, user_id uuid references auth.users, not_after timestamptz);
    create table auth.identities (user_id uuid, provider text, identity_data jsonb);
    create function auth.jwt() returns jsonb language sql stable as $$
      select nullif(current_setting('request.jwt.claims', true), '')::jsonb
    $$;
    create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
    create table public.ax_staff (example text);
    grant select on public.ax_staff to authenticated;
  `);
  await db.exec(migration);
  await db.exec(roleMigration);
  for (const { id, session, email, verified = true } of identities) {
    await db.query('insert into auth.users values ($1, $2, now(), null)', [id, email]);
    await db.query('insert into auth.sessions values ($1, $2, null)', [session, id]);
    await db.query("insert into auth.identities values ($1, 'google', $2)", [id, JSON.stringify({ email, email_verified: verified })]);
  }
  await db.query("insert into p2_private.owner_emails values (encode(sha256(convert_to($1, 'UTF8')), 'hex'))", [identities[0].email]);

  async function assume(identity) {
    await db.exec('reset role; set role authenticated');
    const claims = { sub: identity.id, email: identity.email, session_id: identity.session, amr: [{ method: identity.method ?? 'oauth' }], user_metadata: { role: 'owner', email_verified: true } };
    await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify(claims)]);
    const { rows: [{ role }] } = await db.query('select public.p2_session() as role');
    return role;
  }

  await db.exec('set role anon');
  await assert.rejects(db.query('select * from public.p2_people'), { code: '42501' });
  await assert.rejects(db.query('select public.p2_session()'), { code: '42501' });
  for (const identity of identities) assert.equal(await assume(identity), identity.role);

  const [owner, editor, external, lookalike, , , other] = identities;
  const roster = [
    { employee_id: 'E1', email: editor.email, name: '테스트 인력 가', work_type: '상근', employment_status: '재직' },
    { employee_id: 'E2', email: other.email, name: '테스트 인력 나', work_type: '비상근', employment_status: '재직' },
    { employee_id: 'E3', name: '테스트 인력 다', work_type: '비상근', employment_status: '퇴사' },
  ];
  const performance = [
    { record_key: 'P1', title: '테스트 실적 가', owner_email: editor.email },
    { record_key: 'P2', title: '테스트 실적 나', owner_email: external.email },
    { record_key: 'P3', title: '테스트 실적 다' },
  ];
  const ids = async (table, key) => (await db.query(`select ${key} from public.${table} order by 1`)).rows.map((row) => row[key]);
  const importRows = (kind, rows) => db.query('select public.p2_import($1, $2)', [kind, JSON.stringify(rows)]);
  const grant = (who, decision) => db.query('select public.p2_change_access($1, $2, $3)', [who.id, who.email, decision]);

  await assume(owner);
  await assert.rejects(db.query('select * from public.ax_staff'), { code: '42501' });
  await importRows('people', roster);
  await importRows('people', roster);
  await importRows('performance', performance);
  await assert.rejects(importRows('people', [
    { ...roster[0], employee_id: 'E4', email: null },
    { ...roster[1], employee_id: 'E5', employment_status: 'invalid' },
  ]), { code: '23514' });
  assert.deepEqual(await ids('p2_people', 'employee_id'), ['E1', 'E2', 'E3']);
  assert.deepEqual(await ids('p2_performance', 'record_key'), ['P1', 'P2', 'P3']);

  await assume(editor);
  assert.deepEqual(await ids('p2_people', 'employee_id'), ['E1']);
  assert.deepEqual(await ids('p2_performance', 'record_key'), ['P1']);
  await assert.rejects(grant(other, 'editor_all'), { code: '42501' });
  await assert.rejects(importRows('people', roster), { code: '42501' });
  await assert.rejects(db.query("update public.p2_accounts set decision = 'editor_all'"), { code: '42501' });
  await assert.rejects(db.query("update public.p2_performance set owner_email = 'different@example.test' where record_key = 'P1'"), { code: '42501' });
  assert.equal((await db.query("update public.p2_people set employment_status = '퇴사' where employee_id = 'E1'")).affectedRows, 0);

  await assume(external);
  assert.deepEqual(await ids('p2_performance', 'record_key'), []);
  await assert.rejects(db.query("insert into public.p2_performance (record_key,title) values ('P4','테스트')"), { code: '42501' });
  await assume(owner);
  await grant(external, 'member');
  await grant(editor, 'editor_all');
  assert.equal(await assume(external), 'member');
  assert.deepEqual(await ids('p2_people', 'employee_id'), []);
  assert.deepEqual(await ids('p2_performance', 'record_key'), ['P2']);
  assert.equal(await assume(editor), 'editor_all');
  assert.deepEqual(await ids('p2_people', 'employee_id'), ['E1', 'E2', 'E3']);
  await assume(owner);
  await grant(editor, null);
  assert.equal(await assume(editor), 'editor');
  assert.equal(await assume({ ...editor, session: lookalike.session }), 'unverified');

  const change = (who, role) => db.query('select public.p2_set_workspace_role($1, $2)', [who.email, role]);
  const list = (role) => db.query('select email from public.p2_list_workspace_roles($1, 0)', [role]);
  await assume(owner);
  await assert.rejects(change(owner, 'member'), { code: '22023' });
  await change(editor, 'member');
  assert.deepEqual((await list('member')).rows.map(({ email }) => email), [external.email, editor.email].sort());
  assert.equal(await assume(editor), 'member');
  assert.deepEqual(await ids('p2_people', 'employee_id'), ['E1']);
  await assert.rejects(list('owner'), { code: '42501' });
  await assert.rejects(change(other, 'owner'), { code: '42501' });
  await assume(owner);
  await change(editor, 'pending');
  assert.equal(await assume(editor), 'pending');
  assert.deepEqual(await ids('p2_people', 'employee_id'), []);
  await assume(owner);
  await change(other, 'owner');
  assert.equal(await assume(other), 'owner');
  assert.deepEqual(await ids('p2_people', 'employee_id'), ['E1', 'E2', 'E3']);
});
