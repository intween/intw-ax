import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const read = (name) => readFile(new URL(`../../supabase/migrations/${name}`, import.meta.url), 'utf8');
const ids = [
  { email: 'owner@example.test', role: 'owner' },
  { email: 'p2-synthetic-a@intw.co.kr', role: 'editor' },
  { email: 'p2-synthetic-b@intw.co.kr', role: 'editor' },
].map((x, i) => ({ ...x, id: `00000000-0000-0000-0000-00000000000${i + 1}`, session: `10000000-0000-0000-0000-00000000000${i + 1}` }));

test('parity tables: shared reads, manager-only writes, personal rows isolated, dashboard respects RLS', async (t) => {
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
    create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
    grant execute on function storage.foldername(text) to authenticated;
  `);
  for (const f of ['20261202093525_p2_portal.sql', '20261203012606_p2_workspace_roles.sql', '20261203150000_p2_parity.sql']) await db.exec(await read(f));
  for (const { id, session, email } of ids) {
    await db.query('insert into auth.users values ($1,$2,now(),null)', [id, email]);
    await db.query('insert into auth.sessions values ($1,$2,null)', [session, id]);
    await db.query("insert into auth.identities values ($1,'google',$2)", [id, JSON.stringify({ email, email_verified: true })]);
  }
  await db.query("insert into p2_private.owner_emails values (encode(sha256(convert_to($1,'UTF8')),'hex'))", [ids[0].email]);
  const [owner, a, b] = ids;
  const as = async (who) => {
    await db.exec('reset role; set role authenticated');
    await db.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ sub: who.id, email: who.email, session_id: who.session, amr: [{ method: 'oauth' }] })]);
    return (await db.query('select public.p2_session() as r')).rows[0].r;
  };
  const count = async (table) => Number((await db.query(`select count(*) n from public.${table}`)).rows[0].n);

  assert.equal(await as(owner), 'owner');
  await db.query("insert into p2_bids (bid_no,name,closes_at) values ('1','테스트 공고 가', now() + interval '1 day'), ('2','테스트 공고 나', now() - interval '1 day')");
  await db.query("insert into p2_bid_documents (name,expires_on) values ('테스트 서류', current_date - 1), ('테스트 서류 2', current_date + 10)");
  await db.query("insert into p2_leave_ledger (person_email,person_name,kind,on_date,hours) values ($1,'가','발생','2026-01-01',8), ($2,'나','발생','2026-01-01',8)", [a.email, b.email]);
  await db.query("insert into p2_annual_leave (person_name,person_email) values ('가',$1), ('나',$2)", [a.email, b.email]);
  await db.query("insert into p2_expenses (spent_on,amount,purpose,created_by,created_email) values ('2026-03-01',1000,'테스트',$1,$2)", [owner.id, owner.email]);

  assert.equal(await as(a), 'editor');
  assert.equal(await count('p2_bids'), 2);
  assert.equal(await count('p2_bid_documents'), 2);
  assert.equal(await count('p2_leave_ledger'), 1);
  assert.equal(await count('p2_annual_leave'), 1);
  assert.equal(await count('p2_expenses'), 0);
  await assert.rejects(db.query("insert into p2_bids (bid_no,name) values ('9','x')"), { code: '42501' });
  await assert.rejects(db.query("insert into p2_bid_documents (name) values ('x')"), { code: '42501' });
  await assert.rejects(db.query("insert into p2_leave_ledger (person_name,kind,on_date,hours) values ('가','사용','2026-02-01',1)"), { code: '42501' });
  assert.equal((await db.query("update p2_bid_settings set keywords = 'x'")).affectedRows, 0);
  await assert.rejects(db.query("insert into p2_bids (bid_no,name,url) values ('9','x','javascript:1')"), { code: '42501' });

  await db.query("insert into p2_expenses (spent_on,amount,purpose,created_by,created_email) values ('2026-03-02',2000,'내 지출',$1,$2)", [a.id, a.email]);
  await assert.rejects(db.query("insert into p2_expenses (spent_on,amount,purpose,created_by,created_email) values ('2026-03-02',2000,'남의 이름',$1,$2)", [b.id, b.email]), { code: '42501' });
  await assert.rejects(db.query("insert into p2_expenses (spent_on,amount,purpose,created_by,created_email) values ('2026-03-02',2000,'가짜 메일',$1,'x@example.test')", [a.id]), { code: '42501' });
  assert.equal(await count('p2_expenses'), 1);
  assert.equal((await db.query("delete from p2_expenses where created_by <> $1", [a.id])).affectedRows, 0);

  assert.equal(await as(b), 'editor');
  assert.equal(await count('p2_expenses'), 0);
  assert.equal(await count('p2_leave_ledger'), 1);

  await as(owner);
  assert.equal(await count('p2_expenses'), 2);
  assert.equal(await count('p2_leave_ledger'), 2);
  const dash = (await db.query('select public.p2_dashboard() d')).rows[0].d;
  assert.equal(dash.bids.open, 1);
  assert.equal(dash.bids.urgent, 1);
  assert.equal(dash.documents.expired, 1);
  assert.equal(dash.documents.imminent, 1);
  assert.equal(dash.urgent_bids.length, 1);
  assert.equal(dash.expenses_month.count >= 0, true);

  await db.exec('reset role; set role anon');
  await assert.rejects(db.query('select * from public.p2_bids'), { code: '42501' });
  await assert.rejects(db.query('select public.p2_dashboard()'), { code: '42501' });
});
