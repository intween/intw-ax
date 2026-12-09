import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// 한 사람 = 계정 1개(메인+서브 이메일) 규칙 검사. 합성 데이터만 쓴다.
const read = (name) => readFile(new URL(`../../supabase/migrations/${name}`, import.meta.url), 'utf8');
const who = [
  ['owner', 'owner@example.test'], ['main', 'x-main@example.test'], ['sub', 'x-sub@example.test'],
  ['other', 'y-main@example.test'], ['stray', 'stray@example.test'], ['sub2', 'x-sub2@example.test'],
].map(([key, email], i) => ({ key, email, id: `00000000-0000-0000-0000-00000000000${i + 1}`, session: `10000000-0000-0000-0000-00000000000${i + 1}` }));
const by = Object.fromEntries(who.map((w) => [w.key, w]));

async function boot(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon; create role authenticated; create schema auth;
    grant usage on schema auth to authenticated, anon;
    create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, banned_until timestamptz);
    create table auth.sessions (id uuid primary key, user_id uuid references auth.users, not_after timestamptz);
    create table auth.identities (user_id uuid, provider text, identity_data jsonb);
    create function auth.jwt() returns jsonb language sql stable as $$ select nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
    create schema storage; grant usage on schema storage to authenticated;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit int, allowed_mime_types text[]);
    create table storage.objects (bucket_id text, name text);
    alter table storage.objects enable row level security; grant select on storage.buckets to authenticated;
    grant select, insert, update, delete on storage.objects to authenticated;
    create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
    grant execute on function storage.foldername(text) to authenticated;
  `);
  for (const f of ['20261202093525_p2_portal.sql', '20261203012606_p2_workspace_roles.sql', '20261203023138_p2_parity.sql',
    '20261203040638_p2_people_private.sql', '20261203052138_p2_people_education.sql']) await db.exec(await read(f));
  await db.exec(`alter table p2_people add column person_key text unique;
    alter table p2_people_private add column phone text, add column hr_note text;
    create table p2_access_cards (access_no text primary key, employee_id text);`);
  await db.query(`insert into p2_people (employee_id,email,name,department,position,work_type,employment_status,person_key) values
    ('T-1',$1,'가나다','기획실','매니저','상근','재직','INTW-0001'),
    ('T-2',$2,'라마바','개발팀','대리','상근','재직','INTW-0002'),
    ('T-3',null,'사아자','개발팀','사원','상근','재직','INTW-0003')`, [by.main.email, by.other.email]);
  await db.exec(await read('20261204030951_intlas_people.sql'));
  await db.exec(await read('20261209060000_intlas_person_emails.sql'));
  for (const { id, session, email } of who) {
    await db.query('insert into auth.users values ($1,$2,now(),null)', [id, email]);
    await db.query('insert into auth.sessions values ($1,$2,null)', [session, id]);
    await db.query("insert into auth.identities values ($1,'google',$2)", [id, JSON.stringify({ email, email_verified: true })]);
    await db.query('insert into p2_accounts (user_id,email) values ($1,$2)', [id, email]);
  }
  await db.query("insert into p2_private.owner_emails values (encode(sha256(convert_to($1,'UTF8')),'hex'))", [by.owner.email]);
  const as = async (w) => {
    await db.exec('reset role; set role authenticated');
    await db.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ sub: w.id, email: w.email, session_id: w.session, amr: [{ method: 'oauth' }] })]);
  };
  const role = async (w) => { await as(w); return (await db.query('select p2_private.access_level() r')).rows[0].r; };
  return { db, as, role };
}

test('이메일 표: 기존 명부 이메일이 메인으로 옮겨지고, 매니저만 관리하며, 중복·메인 삭제는 거부', async (t) => {
  const { db, as } = await boot(t);
  await db.exec('reset role');
  assert.deepEqual((await db.query('select email,employee_id,is_primary from p2_people_emails order by email')).rows.map((r) => `${r.employee_id}:${r.is_primary}`), ['T-1:true', 'T-2:true']);

  await as(by.main); // 일반 사용자(승인 전에도 이메일이 명부와 같으면 editor/pending): 이메일 추가 불가
  await assert.rejects(db.query("select public.p2_add_person_email('T-1','x-sub@example.test')"), { code: '42501' });

  await as(by.owner);
  await db.query("select public.p2_add_person_email('T-1','  X-Sub@Example.TEST ')"); // 공백·대문자 정리
  await db.query("select public.p2_add_person_email('T-1','x-sub2@example.test')");
  assert.deepEqual((await db.query("select email,is_primary from p2_people_emails where employee_id='T-1' order by email")).rows.map((r) => `${r.email}:${r.is_primary}`),
    ['x-main@example.test:true', 'x-sub2@example.test:false', 'x-sub@example.test:false']);
  await assert.rejects(db.query("select public.p2_add_person_email('T-2','x-sub@example.test')"), { code: '23505' }); // 이미 다른 사람(T-1)에 연결
  await assert.rejects(db.query("select public.p2_add_person_email('T-2','not-an-email')"), { code: '22023' });
  await assert.rejects(db.query("select public.p2_remove_person_email('T-1','x-main@example.test')"), { code: '23514' }); // 메인 삭제 금지

  // 메인 바꾸기: 명부 이메일(p2_people.email)도 따라간다. 이후 예전 메인은 삭제 가능.
  await db.query("select public.p2_set_main_email('T-1','x-sub@example.test')");
  assert.equal((await db.query("select email from p2_people where employee_id='T-1'")).rows[0].email, 'x-sub@example.test');
  await db.query("select public.p2_remove_person_email('T-1','x-main@example.test')");
  assert.equal((await db.query("select count(*)::int n from p2_people_emails where employee_id='T-1'")).rows[0].n, 2);
  // 명부에서 직접 이메일을 바꿔도 메인으로 동기화되고, 남의 이메일이면 거부
  await db.query("update p2_people set email='x-sub2@example.test' where employee_id='T-1'");
  assert.equal((await db.query("select email from p2_people_emails where employee_id='T-1' and is_primary")).rows[0].email, 'x-sub2@example.test');
  await assert.rejects(db.query("update p2_people set email='y-main@example.test' where employee_id='T-1'"), { code: '23505' });
});

test('본인 판정과 권한은 이메일 목록·사람 단위', async (t) => {
  const { db, as, role } = await boot(t);
  await as(by.owner);
  await db.query("select public.p2_add_person_email('T-1','x-sub@example.test')");
  // 승인 전: 서브 이메일로 로그인해도 같은 사람이지만 본인 자료 수정은 승인 뒤에만
  await as(by.sub);
  assert.equal((await db.query('select p2_private.my_person() p')).rows[0].p, 'T-1');
  await assert.rejects(db.query(`select public.p2_update_own_profile('T-1','{"phone":"1"}')`), { code: '42501' });
  // 승인 전: 연결되지 않은 이메일은 pending, 서브 이메일도 메인과 같은 상태
  assert.equal(await role(by.stray), 'pending');
  assert.equal(await role(by.sub), 'pending');
  // Owner 가 메인 이메일을 member 로 승인 → 서브도 자동으로 member (대기 목록에 안 남음)
  await as(by.owner);
  assert.equal((await db.query("select public.p2_set_workspace_role('x-main@example.test','member') ok")).rows[0].ok, true);
  assert.equal(await role(by.sub), 'member');
  assert.equal(await role(by.main), 'member');
  // 서브 이메일로 로그인해도 내 프로필 수정, 명부 행 읽기, 내 이메일 목록 읽기가 된다
  await as(by.sub);
  assert.equal((await db.query(`select public.p2_update_own_profile('T-1','{"phone":"010-1111-2222"}') ok`)).rows[0].ok, true);
  await assert.rejects(db.query(`select public.p2_update_own_profile('T-2','{"phone":"1"}')`), { code: '42501' });
  assert.deepEqual((await db.query('select employee_id from p2_people')).rows.map((r) => r.employee_id), ['T-1']);
  assert.deepEqual((await db.query('select email from p2_people_emails order by email')).rows.map((r) => r.email), ['x-main@example.test', 'x-sub@example.test']);
  await as(by.owner);
  const pending = (await db.query("select * from public.p2_list_workspace_accounts('pending',0)")).rows;
  assert.deepEqual(pending.map((r) => r.email).sort(), ['stray@example.test', 'x-sub2@example.test', 'y-main@example.test']); // x-sub 는 사라짐
  assert.equal(pending.find((r) => r.email === 'stray@example.test').employee_id, null); // 명부 미연결
  assert.equal(pending.find((r) => r.email === 'y-main@example.test').employee_id, 'T-2'); // 연결된 사람은 사람 정보와 함께
  const members = (await db.query("select * from public.p2_list_workspace_accounts('member',0)")).rows;
  assert.equal(members.length, 1); // 두 로그인이 한 줄
  assert.deepEqual([members[0].employee_id, members[0].email, members[0].sub_count, members[0].registered], ['T-1', 'x-main@example.test', 1, true]);

  // 권한 변경은 사람의 모든 이메일에, 자기 자신(소유자 본인) 변경은 거부
  assert.equal((await db.query("select public.p2_set_workspace_role('x-sub@example.test','editor_all') ok")).rows[0].ok, true);
  assert.equal(await role(by.main), 'editor_all');
  await as(by.owner);
  await assert.rejects(db.query("select public.p2_set_workspace_role('owner@example.test','member')"), { code: '22023' });
  // 서브 이메일이 먼저 지정(overrides)돼 있어도 가장 높은 권한이 모두에게
  await db.exec("reset role; insert into p2_private.role_overrides values ('x-sub@example.test','owner') on conflict (email) do update set assigned_role='owner'");
  assert.equal(await role(by.main), 'owner');
});

test('다른 이메일 연결 요청은 Owner 승인 후에만 연결, 본인 실적·휴가도 이메일 목록 기준', async (t) => {
  const { db, as } = await boot(t);
  await db.exec("reset role; insert into p2_private.role_overrides values ('x-main@example.test','member'),('y-main@example.test','member')");
  await db.exec("insert into p2_performance (record_key,title,owner_email) values ('PF-1','합성 사업','x-sub2@example.test')");
  await as(by.main);
  assert.equal((await db.query('select count(*)::int n from p2_performance')).rows[0].n, 0); // 아직 연결 전
  const id = (await db.query("select public.p2_request_email_link(' X-Sub2@example.test ') id")).rows[0].id;
  await assert.rejects(db.query("select public.p2_decide_email_link($1,true)", [id]), { code: '42501' }); // 본인이 승인 불가
  await assert.rejects(db.query("select public.p2_request_email_link('y-main@example.test')"), { code: '23505' }); // 남의 이메일
  assert.equal((await db.query('select count(*)::int n from p2_email_link_requests')).rows[0].n, 1);
  await as(by.other);
  assert.equal((await db.query('select count(*)::int n from p2_email_link_requests')).rows[0].n, 0); // 남의 요청은 안 보임
  await as(by.owner);
  assert.equal((await db.query('select public.p2_decide_email_link($1,true) p', [id])).rows[0].p, 'T-1');
  await as(by.main);
  assert.equal((await db.query('select count(*)::int n from p2_performance')).rows[0].n, 1); // 서브 이메일 담당 실적이 내 것으로
  assert.equal((await db.query("select count(*)::int n from public.p2_person_performance('T-1')")).rows[0].n, 1);
  await as(by.owner);
  await assert.rejects(db.query('select public.p2_decide_email_link($1,true)', [id]), { code: 'P0002' }); // 이미 처리됨
});

test('권한 상승 방지: owner 가 아니면 owner/editor_all 사람·이메일 연결 불가', async (t) => {
  const { db, as, role } = await boot(t);
  await db.exec("reset role; insert into p2_private.role_overrides values ('x-main@example.test','owner'),('y-main@example.test','editor_all')");
  await as(by.other);
  assert.equal(await role(by.other), 'editor_all');
  await as(by.other);
  await assert.rejects(db.query("select public.p2_add_person_email('T-2','owner@example.test')"), { code: '42501' }); // owner 로그인 이메일을 내 사람에
  await assert.rejects(db.query("select public.p2_add_person_email('T-1','stray@example.test')"), { code: '42501' }); // 내 이메일을 owner 사람에
  await db.query("select public.p2_add_person_email('T-3','stray@example.test')"); // 일반 사람은 매니저가 연결 가능
  assert.equal(await role(by.stray), 'pending');
  await as(by.owner);
  await db.query("select public.p2_add_person_email('T-1','x-sub@example.test')"); // owner 는 가능
  assert.equal(await role(by.sub), 'owner');
});
