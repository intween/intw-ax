import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// INTLAS 인력 마이그레이션(구성원 목록·본인 수정·경력·사진·순서 저장) 권한 검사. 합성 데이터만 쓴다.
const read = (name) => readFile(new URL(`../../supabase/migrations/${name}`, import.meta.url), 'utf8');
const people = [
  { email: 'owner@example.test', role: 'owner' },
  { email: 'p2-synthetic-a@intw.co.kr' },
  { email: 'p2-synthetic-b@intw.co.kr' },
].map((x, i) => ({ ...x, id: `00000000-0000-0000-0000-00000000000${i + 1}`, session: `10000000-0000-0000-0000-00000000000${i + 1}` }));

test('INTLAS people: directory is public-fields only, self-edit is whitelisted, photo path is pinned, reorder is manager-only', async (t) => {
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
    '20261203040638_p2_people_private.sql', '20261203052138_p2_people_education.sql', '2026120400xxxx_intlas_people.sql']) await db.exec(await read(f));
  for (const { id, session, email } of people) {
    await db.query('insert into auth.users values ($1,$2,now(),null)', [id, email]);
    await db.query('insert into auth.sessions values ($1,$2,null)', [session, id]);
    await db.query("insert into auth.identities values ($1,'google',$2)", [id, JSON.stringify({ email, email_verified: true })]);
  }
  await db.query("insert into p2_private.owner_emails values (encode(sha256(convert_to($1,'UTF8')),'hex'))", [people[0].email]);
  const [owner, a, b] = people;
  await db.query(`insert into p2_people (employee_id,email,name,department,position,work_type,employment_status,education_school) values
    ('T-1',$1,'가나다','기획실','매니저','상근','재직','합성대학교'),
    ('T-2',$2,'라마바','개발팀','대리','상근','재직',null),
    ('T-3',null,'퇴사자','개발팀','사원','상근','퇴사',null)`, [a.email, b.email]);
  const as = async (who) => {
    await db.exec('reset role; set role authenticated');
    await db.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ sub: who.id, email: who.email, session_id: who.session, amr: [{ method: 'oauth' }] })]);
  };

  // 목록: 일반 사용자는 재직자만, 공개 항목만. 표 자체는 본인 행만 보인다.
  await as(a);
  const dir = (await db.query('select * from public.p2_directory()')).rows;
  assert.deepEqual(dir.map((r) => r.employee_id).sort(), ['T-1', 'T-2']);
  assert.equal('education_school' in dir[0], false);
  assert.equal((await db.query('select count(*)::int n from p2_people')).rows[0].n, 1);
  await as(owner);
  assert.equal((await db.query('select count(*)::int n from public.p2_directory()')).rows[0].n, 3);

  // 본인 수정: 허용 항목만, 남의 행·허용 밖 항목·남의 사진 이름은 거부.
  await as(a);
  assert.equal((await db.query(`select public.p2_update_own_profile('T-1', '{"phone":"010-0000-0000","education_major":"합성학"}') ok`)).rows[0].ok, true);
  assert.equal((await db.query("select phone, education_major from p2_people where employee_id='T-1'")).rows[0].phone, '010-0000-0000');
  await assert.rejects(db.query(`select public.p2_update_own_profile('T-2', '{"phone":"1"}')`), { code: '42501' });
  await assert.rejects(db.query(`select public.p2_update_own_profile('T-1', '{"department":"해킹"}')`), { code: '22023' });
  await assert.rejects(db.query(`select public.p2_update_own_profile('T-1', '{"photo_path":"../x.jpg"}')`), { code: '22023' });
  const mine = (await db.query("select p2_private.photo_name('T-1') n")).rows[0].n;
  assert.match(mine, /^p_[0-9a-f]{32}\.jpg$/);
  assert.equal((await db.query('select public.p2_update_own_profile($1, $2) ok', ['T-1', JSON.stringify({ photo_path: mine })])).rows[0].ok, true);

  // 사진 보관함: 본인 이름만 올릴 수 있고, 목록은 활성 사용자 모두 읽는다.
  await db.query("insert into storage.objects values ('p2-profile-photos', $1)", [mine]);
  const theirs = (await db.query("select p2_private.photo_name('T-2') n")).rows[0].n;
  await assert.rejects(db.query("insert into storage.objects values ('p2-profile-photos', $1)", [theirs]), { code: '42501' });
  await assert.rejects(db.query("insert into storage.objects values ('p2-profile-photos', 'other.jpg')"), { code: '42501' });
  await as(b);
  assert.equal((await db.query("select count(*)::int n from storage.objects where bucket_id='p2-profile-photos'")).rows[0].n, 1);
  assert.equal((await db.query("select file_size_limit from storage.buckets where id='p2-profile-photos'")).rows[0].file_size_limit, 1048576);

  // 경력 기록: 본인 것만 쓰고 읽는다. 관리자는 모두.
  await as(a);
  await db.query("insert into p2_people_career (employee_id,kind,title) values ('T-1','자격','합성 자격증')");
  await assert.rejects(db.query("insert into p2_people_career (employee_id,kind,title) values ('T-2','경력','남의 것')"), { code: '42501' });
  await as(b);
  assert.equal((await db.query('select count(*)::int n from p2_people_career')).rows[0].n, 0);
  await as(owner);
  assert.equal((await db.query('select count(*)::int n from p2_people_career')).rows[0].n, 1);

  // 조직도 순서 저장은 관리자만.
  await as(a);
  await assert.rejects(db.query(`select public.p2_reorder_people('[{"employee_id":"T-1","department":"개발팀","sort_order":1}]')`), { code: '42501' });
  await as(owner);
  assert.equal((await db.query(`select public.p2_reorder_people('[{"employee_id":"T-1","department":"개발팀","sort_order":1},{"employee_id":"T-2","department":"개발팀","sort_order":2}]') n`)).rows[0].n, 2);
  assert.equal((await db.query("select department, sort_order from p2_people where employee_id='T-1'")).rows[0].department, '개발팀');

  await db.exec('reset role; set role anon');
  await assert.rejects(db.query('select * from public.p2_directory()'), { code: '42501' });
});
