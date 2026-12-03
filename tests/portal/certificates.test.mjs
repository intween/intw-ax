import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const read = name => readFile(new URL(`../../supabase/migrations/${name}`, import.meta.url), 'utf8');
const who = [
  ['owner@example.test', 'owner'], ['all@example.test', 'editor_all'], ['own@intw.co.kr', 'editor'], ['guest@example.test', 'pending'],
].map(([email, role], i) => ({ email, role, id: `00000000-0000-0000-0000-00000000000${i + 1}`, session: `10000000-0000-0000-0000-00000000000${i + 1}` }));

test('증명서 양식 버킷은 Owner만 읽고 쓰며, 발급 이력은 개인 값 없이 Owner만 조회한다', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth; grant usage on schema auth to authenticated, anon;
    create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, banned_until timestamptz);
    create table auth.sessions (id uuid primary key, user_id uuid references auth.users, not_after timestamptz);
    create table auth.identities (user_id uuid, provider text, identity_data jsonb);
    create function auth.jwt() returns jsonb language sql stable as $$ select nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
    create schema storage; grant usage on schema storage to authenticated;
    create table storage.buckets (id text primary key, name text, public boolean default false, file_size_limit bigint);
    create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text, unique (bucket_id, name));
    alter table storage.objects enable row level security;
    grant select, insert, update, delete on storage.objects to authenticated;
  `);
  for (const name of ['20261202093525_p2_portal.sql', '20261203012606_p2_workspace_roles.sql', '20261203023101_p2_certificate_templates.sql']) await db.exec(await read(name));
  const parity = await read('20261203023138_p2_parity.sql');
  await db.exec(parity.slice(parity.indexOf('create function p2_private.is_manager'), parity.indexOf('-- ── 입찰공고')));
  const privSql = await read('20261203040638_p2_people_private.sql');
  await db.exec(privSql.slice(0, privSql.indexOf('-- 금액')));
  await db.exec('grant select, insert, update, delete on public.p2_people_private to authenticated'); // Supabase 기본 권한과 같게
  for (const { id, session, email } of who) {
    await db.query('insert into auth.users values ($1, $2, now(), null)', [id, email]);
    await db.query('insert into auth.sessions values ($1, $2, null)', [session, id]);
    await db.query("insert into auth.identities values ($1, 'google', $2)", [id, JSON.stringify({ email, email_verified: true })]);
  }
  await db.query("insert into p2_private.owner_emails values (encode(sha256(convert_to($1, 'UTF8')), 'hex'))", [who[0].email]);
  await db.query("insert into p2_private.role_overrides(email, assigned_role) values ($1, 'editor_all')", [who[1].email]);
  const assume = async identity => {
    await db.exec('reset role; set role authenticated');
    await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub: identity.id, email: identity.email, session_id: identity.session, amr: [{ method: 'oauth' }] })]);
    return (await db.query('select public.p2_session() as role')).rows[0].role;
  };
  const [owner, all, own, guest] = who;
  assert.equal((await db.query("select public from storage.buckets where id = 'certificate-templates'")).rows[0].public, false);

  assert.equal(await assume(owner), 'owner');
  await db.query("insert into storage.objects (bucket_id, name) values ('certificate-templates', 'employment/template.hwpx')");
  assert.equal((await db.query("select * from storage.objects")).rows.length, 1);
  assert.equal((await db.query("update storage.objects set name = 'employment/template.hwpx' where bucket_id = 'certificate-templates'")).affectedRows, 1);
  await db.query("insert into public.p2_certificate_log (issued_by, kind, format, people_count) values ($1, 'employment', 'pdf', 2)", [owner.email]);

  for (const identity of [all, own, guest]) {
    await assume(identity);
    assert.equal((await db.query('select * from storage.objects')).rows.length, 0, `${identity.role} 읽기 불가`);
    await assert.rejects(db.query("insert into storage.objects (bucket_id, name) values ('certificate-templates', 'x')"), { code: '42501' });
    assert.equal((await db.query("update storage.objects set name = 'y'")).affectedRows, 0);
    assert.equal((await db.query('delete from storage.objects')).affectedRows, 0);
    assert.equal((await db.query('select * from public.p2_certificate_log')).rows.length, 0, `${identity.role} 이력 조회 불가`);
  }
  await assume(all);
  await db.query("insert into public.p2_certificate_log (issued_by, kind, format, people_count) values ($1, 'career', 'pdf', 1)", [all.email]);
  await assert.rejects(db.query("insert into public.p2_certificate_log (issued_by, kind, format, people_count) values ('someone@else.test', 'career', 'pdf', 1)"), { code: '42501' });
  await assume(own);
  await assert.rejects(db.query("insert into public.p2_certificate_log (issued_by, kind, format, people_count) values ($1, 'career', 'pdf', 1)", [own.email]), { code: '42501' });
  await assume(owner);
  assert.equal((await db.query('select * from public.p2_certificate_log')).rows.length, 2);
  assert.equal((await db.query('delete from storage.objects')).affectedRows, 1);

  // 비공개 인적사항: Owner·전체관리자만 읽고 쓴다(합성 값).
  await db.exec('reset role');
  await db.query("insert into public.p2_people (employee_id, name, work_type, employment_status) values ('S9', '합성 사람', '상근', '재직') on conflict do nothing");
  await db.query("insert into public.p2_people_private values ('S9', '1995-05-06', '여', '합성시 합성로 9')");
  await assume(owner);
  assert.equal((await db.query('select * from public.p2_people_private')).rows.length, 1);
  await assume(who[1]);
  assert.equal((await db.query('select * from public.p2_people_private')).rows.length, 1);
  for (const other of [own, who[3]]) {
    await assume(other);
    assert.equal((await db.query('select * from public.p2_people_private')).rows.length, 0);
    assert.equal((await db.query("update public.p2_people_private set address = 'x'")).affectedRows, 0);
  }
  await db.exec('reset role; set role anon');
  await assert.rejects(db.query('select * from public.p2_people_private'), { code: '42501' });
  await db.exec('reset role');
});
