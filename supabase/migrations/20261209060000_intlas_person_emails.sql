-- INTLAS 라운드 4: 한 사람 = 계정 1개, 이메일 여러 개(메인 1 + 서브 N).
-- 적용 순서: 20261204030951_intlas_people.sql 이후. 실제 사람·이메일 값은 이 파일에 넣지 않는다(연결은 적용 후 별도 SQL).
begin;

-- ── 1) 사람 ↔ 이메일 표 ────────────────────────────────────────────────
create table public.p2_people_emails (
  email text primary key check (email = lower(btrim(email)) and length(email) between 3 and 254 and email ~ '^[^@[:space:]]+@[^@[:space:]]+$'),
  employee_id text not null references public.p2_people(employee_id) on update cascade on delete cascade,
  is_primary boolean not null default false,
  added_by text,
  created_at timestamptz not null default now()
);
create unique index p2_people_emails_one_primary on public.p2_people_emails (employee_id) where is_primary;
create index p2_people_emails_person on public.p2_people_emails (employee_id);
alter table public.p2_people_emails enable row level security;
revoke all on public.p2_people_emails from public, anon, authenticated;
grant select on public.p2_people_emails to authenticated;

-- 기존 명부 이메일은 메인으로 옮긴다(같은 이메일이 여럿이면 하나만).
insert into public.p2_people_emails (email, employee_id, is_primary, added_by)
select distinct on (lower(btrim(p.email))) lower(btrim(p.email)), p.employee_id, true, 'migration'
from public.p2_people p
where p.email is not null and lower(btrim(p.email)) ~ '^[^@[:space:]]+@[^@[:space:]]+$' and length(btrim(p.email)) <= 254
order by lower(btrim(p.email)), p.employee_id
on conflict do nothing;

create or replace function p2_private.norm_email(t text) returns text
language sql immutable set search_path = '' as $$ select lower(btrim(t)) $$;

-- ── 2) “나”는 누구인가: 로그인 이메일이 어떤 사람의 메인/서브이면 그 사람 ──────────
create or replace function p2_private.person_of(address text) returns text
language sql stable security definer set search_path = '' as $$
  select e.employee_id from public.p2_people_emails e where e.email = p2_private.norm_email(address) limit 1;
$$;
create or replace function p2_private.my_person() returns text
language sql stable security definer set search_path = '' as $$
  select p2_private.person_of(p2_private.verified_email());
$$;
-- 내 로그인 이메일 + 같은 사람에 연결된 모든 이메일
create or replace function p2_private.my_emails() returns setof text
language sql stable security definer set search_path = '' as $$
  select e.email from public.p2_people_emails e where e.employee_id = p2_private.my_person()
  union
  select p2_private.verified_email() where p2_private.verified_email() is not null;
$$;
create or replace function p2_private.owns_person(person text) returns boolean
language sql stable security definer set search_path = '' as $$
  -- 승인 전(pending)에는 명부와 이메일이 같아도 본인 자료를 고칠 수 없다.
  select person is not null and person = p2_private.my_person() and p2_private.is_active();
$$;

-- ── 3) 권한은 사람 단위: 연결된 이메일 중 하나라도 지정된 권한이 있으면 모두 같은 권한(가장 높은 것) ──
create or replace function p2_private.effective_role(address text, legacy_decision text) returns text
language sql stable security definer set search_path = '' as $$
  with addrs as (
    select p2_private.norm_email(address) as email
    union
    select e.email from public.p2_people_emails e where e.employee_id = p2_private.person_of(address)
  ), ranked as (
    select r.assigned_role as role,
      case r.assigned_role when 'owner' then 4 when 'editor_all' then 3 when 'member' then 2 else 1 end as rank
    from p2_private.role_overrides r join addrs a on a.email = r.email
  ), decisions as (
    select d as role, case d when 'editor_all' then 2 else 1 end as rank
    from (select legacy_decision as d
      union all select a.decision from public.p2_accounts a join addrs s on s.email = a.email) x
    where d in ('editor_all', 'member')
  )
  select coalesce(
    (select role from ranked order by rank desc limit 1),
    case
      when exists (select 1 from p2_private.owner_emails o join addrs a
        on o.digest = encode(sha256(convert_to(a.email, 'UTF8')), 'hex')) then 'owner'
      when exists (select 1 from decisions) then (select role from decisions order by rank desc limit 1)
      when exists (select 1 from addrs where email ~ '^[^@[:space:]]+@intw[.]co[.]kr$') then 'editor'
      else 'pending'
    end);
$$;

-- 지정(override)은 사람의 모든 이메일에 같은 값으로 기록한다. 로그인 전 서브 이메일도 포함.
create or replace function p2_private.set_workspace_role(address text, new_role text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare a text := p2_private.norm_email(address); pid text;
begin
  perform pg_advisory_xact_lock(25112026, 2);
  if p2_private.access_level() <> 'owner' then raise insufficient_privilege; end if;
  if a is null or a in (select p2_private.my_emails())
    or new_role is null or new_role not in ('owner','editor_all','member','pending') then
    raise invalid_parameter_value;
  end if;
  pid := p2_private.person_of(a);
  if not exists (
    select 1 from public.p2_accounts x join auth.users u on u.id = x.user_id
    where lower(u.email) = x.email and (x.email = a or x.email in (select e.email from public.p2_people_emails e where e.employee_id = pid))
  ) and not exists (
    select 1 from p2_private.role_overrides r
    where r.email = a or r.email in (select e.email from public.p2_people_emails e where e.employee_id = pid)
  ) then return false; end if;
  insert into p2_private.role_overrides(email, assigned_role)
  select x, new_role from (select a as x union select e.email from public.p2_people_emails e where e.employee_id = pid) s
  on conflict (email) do update set assigned_role = excluded.assigned_role, updated_at = now();
  return true;
end;
$$;

-- 관리자 계정 목록: 사람 단위로 묶는다. employee_id 가 null 이면 “명부 미연결” 이메일.
create or replace function p2_private.list_workspace_accounts(group_role text, offset_rows integer)
returns table (employee_id text, person_key text, person_name text, email text, sub_count integer,
  display_name text, account_role text, registered boolean, is_self boolean, total bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if p2_private.access_level() <> 'owner' then raise insufficient_privilege; end if;
  if group_role is null or group_role not in ('owner','editor','member','pending')
    or offset_rows is null or offset_rows < 0 or offset_rows > 500000 then raise invalid_parameter_value; end if;
  return query
  with known as (
    select a.email, a.display_name, p2_private.effective_role(a.email, a.decision) as account_role, true as registered
    from public.p2_accounts a join auth.users u on u.id = a.user_id and lower(u.email) = a.email
    union all
    select r.email, null::text, r.assigned_role, false
    from p2_private.role_overrides r
    where not exists (select 1 from public.p2_accounts a join auth.users u
      on u.id = a.user_id and lower(u.email) = a.email where a.email = r.email)
  ), linked as (
    select k.*, e.employee_id as pid from known k left join public.p2_people_emails e on e.email = k.email
  ), grouped as (
    select l.pid as employee_id, max(p.person_key) as person_key, max(p.name) as person_name,
      coalesce((select m.email from public.p2_people_emails m where m.employee_id = l.pid and m.is_primary), min(l.email)) as email,
      (select count(*)::int from public.p2_people_emails m where m.employee_id = l.pid and not m.is_primary) as sub_count,
      max(l.display_name) as display_name,
      (array_agg(l.account_role order by case l.account_role when 'owner' then 4 when 'editor_all' then 3 when 'editor' then 2 when 'member' then 2 else 1 end desc))[1] as account_role,
      bool_or(l.registered) as registered,
      bool_or(l.email in (select p2_private.my_emails())) as is_self
    from linked l left join public.p2_people p on p.employee_id = l.pid
    where l.pid is not null group by l.pid
    union all
    select null, null, null, l.email, 0, l.display_name, l.account_role, l.registered,
      l.email in (select p2_private.my_emails())
    from linked l where l.pid is null
  )
  select g.employee_id, g.person_key, g.person_name, g.email, g.sub_count, g.display_name, g.account_role,
    g.registered, g.is_self, count(*) over()
  from grouped g
  where (case when g.account_role = 'editor_all' then 'editor' else g.account_role end) = group_role
  order by coalesce(g.person_name, g.email), g.email limit 50 offset offset_rows;
end;
$$;

-- 권한 상승 방지: owner 가 아니면 owner/editor_all 권한이 걸린 사람·이메일은 연결할 수 없다.
-- (직접 SQL·마이그레이션처럼 로그인 세션이 없을 때는 검사하지 않는다)
create or replace function p2_private.guard_email_link(person text, address text) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or p2_private.access_level() = 'owner' then return; end if;
  if p2_private.effective_role(address, null) in ('owner', 'editor_all')
    or exists (select 1 from public.p2_people_emails e where e.employee_id = person
      and p2_private.effective_role(e.email, null) in ('owner', 'editor_all')) then
    raise insufficient_privilege using message = 'only owner can link emails of privileged accounts';
  end if;
end;
$$;

-- ── 4) 이메일 관리(매니저/owner 만). 값은 lower+trim 으로 통일 ──────────────────────
create or replace function p2_private.link_email(person text, address text, make_main boolean, who text) returns void
language plpgsql security definer set search_path = '' as $$
declare a text := p2_private.norm_email(address);
begin
  if a is null or length(a) > 254 or a !~ '^[^@[:space:]]+@[^@[:space:]]+$' then raise invalid_parameter_value; end if;
  if not exists (select 1 from public.p2_people where employee_id = person) then raise no_data_found; end if;
  perform p2_private.guard_email_link(person, a);
  if exists (select 1 from public.p2_people_emails where email = a) then
    raise unique_violation using message = 'email already linked';
  end if;
  if make_main or not exists (select 1 from public.p2_people_emails where employee_id = person and is_primary) then
    update public.p2_people_emails set is_primary = false where employee_id = person and is_primary;
    insert into public.p2_people_emails (email, employee_id, is_primary, added_by) values (a, person, true, who);
  else
    insert into public.p2_people_emails (email, employee_id, is_primary, added_by) values (a, person, false, who);
  end if;
end;
$$;

create or replace function p2_private.add_person_email(person text, address text, make_main boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not p2_private.is_manager() then raise insufficient_privilege; end if;
  perform p2_private.link_email(person, address, coalesce(make_main, false), p2_private.verified_email());
end;
$$;

create or replace function p2_private.remove_person_email(person text, address text) returns void
language plpgsql security definer set search_path = '' as $$
declare a text := p2_private.norm_email(address); main boolean;
begin
  if not p2_private.is_manager() then raise insufficient_privilege; end if;
  select is_primary into main from public.p2_people_emails where email = a and employee_id = person;
  if not found then raise no_data_found; end if;
  if main then raise check_violation using message = 'primary email cannot be removed'; end if;
  delete from public.p2_people_emails where email = a and employee_id = person;
end;
$$;

create or replace function p2_private.set_main_email(person text, address text) returns void
language plpgsql security definer set search_path = '' as $$
declare a text := p2_private.norm_email(address);
begin
  if not p2_private.is_manager() then raise insufficient_privilege; end if;
  if not exists (select 1 from public.p2_people_emails where email = a and employee_id = person) then raise no_data_found; end if;
  update public.p2_people_emails set is_primary = false where employee_id = person and is_primary and email <> a;
  update public.p2_people_emails set is_primary = true where email = a;
end;
$$;

-- 명부(p2_people.email)는 메인 이메일의 복사본으로 유지한다. 두 방향 모두 같은 값이면 아무 일도 하지 않는다.
create or replace function p2_private.sync_primary_email() returns trigger
language plpgsql security definer set search_path = '' as $$
declare pid text := coalesce(new.employee_id, old.employee_id); main text;
begin
  select email into main from public.p2_people_emails where employee_id = pid and is_primary;
  if main is not null then
    update public.p2_people set email = main where employee_id = pid and email is distinct from main;
  end if;
  return null;
end;
$$;
create trigger p2_people_emails_sync after insert or update or delete on public.p2_people_emails
  for each row execute function p2_private.sync_primary_email();

create or replace function p2_private.sync_people_email() returns trigger
language plpgsql security definer set search_path = '' as $$
declare a text := p2_private.norm_email(new.email);
begin
  if a is null or a = '' then return null; end if;
  if exists (select 1 from public.p2_people_emails where email = a and employee_id = new.employee_id and is_primary) then return null; end if;
  if exists (select 1 from public.p2_people_emails where email = a and employee_id <> new.employee_id) then
    raise unique_violation using message = 'email already linked';
  end if;
  perform p2_private.guard_email_link(new.employee_id, a);
  update public.p2_people_emails set is_primary = false where employee_id = new.employee_id and is_primary;
  insert into public.p2_people_emails (email, employee_id, is_primary, added_by) values (a, new.employee_id, true, 'roster')
    on conflict (email) do update set is_primary = true;
  return null;
end;
$$;
create trigger p2_people_email_sync after insert or update of email on public.p2_people
  for each row execute function p2_private.sync_people_email();

-- ── 5) 본인의 “다른 이메일 연결 요청” → Owner 승인 ─────────────────────────────────
create table public.p2_email_link_requests (
  id bigint generated always as identity primary key,
  employee_id text not null references public.p2_people(employee_id) on update cascade on delete cascade,
  email text not null check (email = lower(btrim(email)) and length(email) <= 254 and email ~ '^[^@[:space:]]+@[^@[:space:]]+$'),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  requested_at timestamptz not null default now(),
  decided_at timestamptz
);
create unique index p2_email_link_requests_pending on public.p2_email_link_requests (employee_id, email) where status = 'pending';
alter table public.p2_email_link_requests enable row level security;
revoke all on public.p2_email_link_requests from public, anon, authenticated;
grant select on public.p2_email_link_requests to authenticated;

create or replace function p2_private.request_email_link(address text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare a text := p2_private.norm_email(address); pid text := p2_private.my_person(); new_id bigint;
begin
  if not p2_private.is_active() then raise insufficient_privilege; end if;
  if pid is null then raise no_data_found; end if;
  if a is null or length(a) > 254 or a !~ '^[^@[:space:]]+@[^@[:space:]]+$' then raise invalid_parameter_value; end if;
  if exists (select 1 from public.p2_people_emails where email = a) then raise unique_violation using message = 'email already linked'; end if;
  insert into public.p2_email_link_requests (employee_id, email) values (pid, a) returning id into new_id;
  return new_id;
end;
$$;

create or replace function p2_private.decide_email_link(request_id bigint, approve boolean) returns text
language plpgsql security definer set search_path = '' as $$
declare r public.p2_email_link_requests;
begin
  if p2_private.access_level() <> 'owner' then raise insufficient_privilege; end if;
  select * into r from public.p2_email_link_requests where id = request_id and status = 'pending' for update;
  if not found then raise no_data_found; end if;
  if approve then perform p2_private.link_email(r.employee_id, r.email, false, p2_private.verified_email()); end if;
  update public.p2_email_link_requests set status = case when approve then 'approved' else 'rejected' end, decided_at = now()
    where id = request_id;
  return r.employee_id;
end;
$$;

-- ── 6) 정책: “본인” 판정을 이메일 목록 기준으로 ────────────────────────────────────
create policy p2_people_emails_read on public.p2_people_emails for select to authenticated using (
  (select p2_private.is_manager()) or employee_id = (select p2_private.my_person()));
create policy p2_email_link_requests_read on public.p2_email_link_requests for select to authenticated using (
  (select p2_private.access_level()) = 'owner' or employee_id = (select p2_private.my_person()));

alter policy p2_people_read on public.p2_people using (
  (select p2_private.access_level()) in ('owner', 'editor_all')
  or ((select p2_private.access_level()) in ('editor', 'member') and employee_id = (select p2_private.my_person())));

alter policy p2_performance_read on public.p2_performance using (
  (select p2_private.access_level()) in ('owner', 'editor_all')
  or ((select p2_private.access_level()) in ('editor', 'member') and lower(owner_email) in (select p2_private.my_emails())));
alter policy p2_performance_insert on public.p2_performance with check (
  (select p2_private.access_level()) in ('owner', 'editor_all')
  or ((select p2_private.access_level()) in ('editor', 'member') and lower(owner_email) in (select p2_private.my_emails())));
alter policy p2_performance_update on public.p2_performance using (
  (select p2_private.access_level()) in ('owner', 'editor_all')
  or ((select p2_private.access_level()) in ('editor', 'member') and lower(owner_email) in (select p2_private.my_emails())))
with check (
  (select p2_private.access_level()) in ('owner', 'editor_all')
  or ((select p2_private.access_level()) in ('editor', 'member') and lower(owner_email) in (select p2_private.my_emails())));
alter policy p2_leave_read on public.p2_leave_ledger using (
  (select p2_private.is_manager())
  or ((select p2_private.is_active()) and lower(person_email) in (select p2_private.my_emails())));
alter policy p2_annual_read on public.p2_annual_leave using (
  (select p2_private.is_manager())
  or ((select p2_private.is_active()) and lower(person_email) in (select p2_private.my_emails())));

-- 동료 실적(담당자 이메일 = 그 사람의 어느 이메일이든)
create or replace function p2_private.person_performance(person text) returns table (
  record_key text, title text, client text, year text, category text, contract_period text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not p2_private.is_active() then raise insufficient_privilege; end if;
  if not (p2_private.is_manager() or p2_private.is_current(person)) then return; end if;
  return query
  select f.record_key, f.title, coalesce(nullif(f.client, ''), f.issuer), f.year, f.category, f.contract_period
  from public.p2_performance f
  where lower(f.owner_email) in (select e.email from public.p2_people_emails e where e.employee_id = person)
  order by f.year desc nulls last, f.record_key limit 200;
end;
$$;

-- ── 7) 공개 함수(RPC) ───────────────────────────────────────────────────────────
create or replace function public.p2_list_workspace_accounts(group_role text, offset_rows integer)
returns table (employee_id text, person_key text, person_name text, email text, sub_count integer,
  display_name text, account_role text, registered boolean, is_self boolean, total bigint)
language sql stable security invoker set search_path = '' as $$ select * from p2_private.list_workspace_accounts(group_role, offset_rows) $$;
create or replace function public.p2_add_person_email(p_employee_id text, p_email text, p_make_main boolean default false) returns void
language sql security invoker set search_path = '' as $$ select p2_private.add_person_email(p_employee_id, p_email, p_make_main) $$;
create or replace function public.p2_remove_person_email(p_employee_id text, p_email text) returns void
language sql security invoker set search_path = '' as $$ select p2_private.remove_person_email(p_employee_id, p_email) $$;
create or replace function public.p2_set_main_email(p_employee_id text, p_email text) returns void
language sql security invoker set search_path = '' as $$ select p2_private.set_main_email(p_employee_id, p_email) $$;
create or replace function public.p2_request_email_link(p_email text) returns bigint
language sql security invoker set search_path = '' as $$ select p2_private.request_email_link(p_email) $$;
create or replace function public.p2_decide_email_link(p_request_id bigint, p_approve boolean) returns text
language sql security invoker set search_path = '' as $$ select p2_private.decide_email_link(p_request_id, p_approve) $$;

revoke execute on function
  p2_private.norm_email(text), p2_private.person_of(text), p2_private.guard_email_link(text,text), p2_private.my_person(), p2_private.my_emails(),
  p2_private.link_email(text,text,boolean,text), p2_private.add_person_email(text,text,boolean),
  p2_private.remove_person_email(text,text), p2_private.set_main_email(text,text),
  p2_private.sync_primary_email(), p2_private.sync_people_email(),
  p2_private.request_email_link(text), p2_private.decide_email_link(bigint,boolean),
  p2_private.list_workspace_accounts(text,integer),
  public.p2_list_workspace_accounts(text,integer), public.p2_add_person_email(text,text,boolean),
  public.p2_remove_person_email(text,text), public.p2_set_main_email(text,text),
  public.p2_request_email_link(text), public.p2_decide_email_link(bigint,boolean)
  from public, anon, authenticated;
-- 정책·함수 안에서 로그인한 사용자 권한으로 호출되는 것만 연다.
grant execute on function
  p2_private.my_person(), p2_private.my_emails(),
  p2_private.add_person_email(text,text,boolean), p2_private.remove_person_email(text,text), p2_private.set_main_email(text,text),
  p2_private.request_email_link(text), p2_private.decide_email_link(bigint,boolean), p2_private.list_workspace_accounts(text,integer),
  public.p2_list_workspace_accounts(text,integer), public.p2_add_person_email(text,text,boolean),
  public.p2_remove_person_email(text,text), public.p2_set_main_email(text,text),
  public.p2_request_email_link(text), public.p2_decide_email_link(bigint,boolean)
  to authenticated;

commit;
