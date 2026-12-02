begin;

create schema p2_private;
revoke all on schema p2_private from public, anon, authenticated;
grant usage on schema p2_private to authenticated;

-- Provision digests privately. Only an administrator with database access can write here.
create table p2_private.owner_emails (
  digest text primary key check (digest ~ '^[a-f0-9]{64}$')
);
alter table p2_private.owner_emails enable row level security;
revoke all on p2_private.owner_emails from public, anon, authenticated;

create table public.p2_accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  display_name text check (length(display_name) between 1 and 120),
  department text check (length(department) between 1 and 120),
  decision text check (decision in ('member', 'editor_all')),
  joined_at timestamptz not null default now()
);

create table public.p2_people (
  employee_id text primary key check (length(btrim(employee_id)) between 1 and 100),
  email text unique check (email = lower(email) and length(email) <= 254 and email ~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'),
  name text not null check (length(btrim(name)) between 1 and 120),
  department text check (length(department) <= 120),
  position text check (length(position) <= 120),
  work_type text not null check (work_type in ('상근', '비상근')),
  employment_status text not null check (employment_status in ('재직', '퇴사')),
  hired_on date,
  left_on date,
  employment_period text check (length(employment_period) <= 120),
  check (hired_on <= left_on)
);

create table public.p2_performance (
  record_key text primary key check (length(btrim(record_key)) between 1 and 180),
  title text not null check (length(btrim(title)) between 1 and 300),
  client text check (length(client) <= 160),
  issuer text check (length(issuer) <= 160),
  evidence_status text check (length(evidence_status) <= 120),
  department text check (length(department) <= 120),
  year text check (year ~ '^[0-9]{4}$'),
  amount text check (amount ~ '^-?[0-9]{1,27}([.][0-9]{1,2})?$'),
  contract_on date,
  contract_period text check (length(contract_period) <= 160),
  started_on date,
  ended_on date,
  category text check (length(category) <= 120),
  note text check (length(note) <= 1000),
  owner_email text check (owner_email = lower(owner_email) and length(owner_email) <= 254 and owner_email ~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'),
  check (started_on <= ended_on)
);
create index p2_performance_owner on public.p2_performance (owner_email, record_key);

alter table public.p2_accounts enable row level security;
alter table public.p2_people enable row level security;
alter table public.p2_performance enable row level security;
revoke all on public.p2_accounts, public.p2_people, public.p2_performance from public, anon, authenticated;
grant select on public.p2_accounts to authenticated;
grant update (display_name, department) on public.p2_accounts to authenticated;
grant select, insert, update on public.p2_people, public.p2_performance to authenticated;

-- Read server-managed identity records, never authorization claims from user metadata.
create function p2_private.verified_email() returns text
language sql stable security definer set search_path = '' as $$
  select lower(u.email)
  from auth.users u
  join auth.sessions s on s.user_id = u.id
  where u.id = auth.uid()
    and s.id::text = auth.jwt()->>'session_id'
    and (s.not_after is null or s.not_after > now())
    and u.email_confirmed_at is not null
    and (u.banned_until is null or u.banned_until <= now())
    and lower(u.email) = lower(auth.jwt()->>'email')
    and auth.jwt()->'amr' @> '[{"method":"oauth"}]'::jsonb
    and exists (
      select 1 from auth.identities i
      where i.user_id = u.id and i.provider = 'google'
        and i.identity_data->'email_verified' = 'true'::jsonb
        and lower(i.identity_data->>'email') = lower(u.email)
    );
$$;

create function p2_private.access_level() returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  verified text := p2_private.verified_email();
  saved_decision text;
begin
  if verified is null then return 'unverified'; end if;
  if exists (select 1 from p2_private.owner_emails
    where digest = encode(sha256(convert_to(verified, 'UTF8')), 'hex'))
  then return 'owner'; end if;
  select decision into saved_decision from public.p2_accounts
    where user_id = auth.uid() and email = verified;
  if saved_decision = 'editor_all' then return 'editor_all'; end if;
  if verified ~ '^[^@[:space:]]+@intw[.]co[.]kr$' then return 'editor'; end if;
  if saved_decision = 'member' then return 'member'; end if;
  return 'pending';
end;
$$;

create function p2_private.ensure_account() returns text
language plpgsql security definer set search_path = '' as $$
declare verified text := p2_private.verified_email();
begin
  if auth.uid() is null or verified is null then return 'unverified'; end if;
  insert into public.p2_accounts (user_id, email) values (auth.uid(), verified)
  on conflict (user_id) do update set email = excluded.email, decision = null,
    display_name = null, department = null, joined_at = now()
    where p2_accounts.email <> excluded.email;
  return p2_private.access_level();
end;
$$;

create function p2_private.change_access(target uuid, expected_email text, new_decision text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or p2_private.access_level() <> 'owner' then
    raise insufficient_privilege;
  end if;
  if new_decision is not null and new_decision not in ('member', 'editor_all') then
    raise invalid_parameter_value;
  end if;
  update public.p2_accounts set decision = new_decision
  where user_id = target and email = expected_email
    and not exists (select 1 from p2_private.owner_emails
      where digest = encode(sha256(convert_to(expected_email, 'UTF8')), 'hex'));
  return found;
end;
$$;

revoke execute on all functions in schema p2_private from public, anon, authenticated;
grant execute on all functions in schema p2_private to authenticated;

create function public.p2_session() returns text
language sql security invoker set search_path = '' as $$
  select p2_private.ensure_account();
$$;
create function public.p2_change_access(target uuid, expected_email text, new_decision text) returns boolean
language sql security invoker set search_path = '' as $$
  select p2_private.change_access(target, expected_email, new_decision);
$$;

create policy p2_account_read on public.p2_accounts for select to authenticated using (
  (select p2_private.access_level()) = 'owner'
  or (user_id = (select auth.uid()) and email = (select p2_private.verified_email()))
);
create policy p2_account_profile on public.p2_accounts for update to authenticated
using (
  user_id = (select auth.uid()) and email = (select p2_private.verified_email())
  and (select p2_private.access_level()) in ('owner', 'editor_all', 'editor', 'member')
)
with check (user_id = (select auth.uid()) and email = (select p2_private.verified_email()));

create policy p2_people_read on public.p2_people for select to authenticated using (
  (select p2_private.access_level()) in ('owner', 'editor_all')
  or ((select p2_private.access_level()) = 'editor' and email = (select p2_private.verified_email()))
);
create policy p2_people_insert on public.p2_people for insert to authenticated
with check ((select p2_private.access_level()) in ('owner', 'editor_all'));
create policy p2_people_update on public.p2_people for update to authenticated
using ((select p2_private.access_level()) in ('owner', 'editor_all'))
with check ((select p2_private.access_level()) in ('owner', 'editor_all'));

create policy p2_performance_read on public.p2_performance for select to authenticated using (
  (select p2_private.access_level()) in ('owner', 'editor_all')
  or ((select p2_private.access_level()) in ('editor', 'member') and owner_email = (select p2_private.verified_email()))
);
create policy p2_performance_insert on public.p2_performance for insert to authenticated with check (
  (select p2_private.access_level()) in ('owner', 'editor_all')
  or ((select p2_private.access_level()) in ('editor', 'member') and owner_email = (select p2_private.verified_email()))
);
create policy p2_performance_update on public.p2_performance for update to authenticated using (
  (select p2_private.access_level()) in ('owner', 'editor_all')
  or ((select p2_private.access_level()) in ('editor', 'member') and owner_email = (select p2_private.verified_email()))
) with check (
  (select p2_private.access_level()) in ('owner', 'editor_all')
  or ((select p2_private.access_level()) in ('editor', 'member') and owner_email = (select p2_private.verified_email()))
);

-- One statement per batch. An invalid row or unauthorized change aborts the whole upsert.
create function public.p2_import(target text, rows jsonb) returns integer
language plpgsql security invoker set search_path = '' as $$
declare applied integer;
begin
  if (select p2_private.access_level()) not in ('owner', 'editor_all') then raise insufficient_privilege; end if;
  if jsonb_typeof(rows) is distinct from 'array' or jsonb_array_length(rows) not between 1 and 1500 then
    raise invalid_parameter_value;
  end if;
  if target = 'people' then
    insert into public.p2_people (employee_id, email, name, department, position, work_type, employment_status, hired_on, left_on, employment_period)
    select employee_id, email, name, department, position, work_type, employment_status, hired_on, left_on, employment_period
    from jsonb_populate_recordset(null::public.p2_people, rows) order by employee_id
    on conflict (employee_id) do update set email = excluded.email, name = excluded.name, department = excluded.department,
      position = excluded.position, work_type = excluded.work_type,
      employment_status = excluded.employment_status, hired_on = excluded.hired_on, left_on = excluded.left_on,
      employment_period = excluded.employment_period;
  elsif target = 'performance' then
    insert into public.p2_performance (record_key, title, client, issuer, evidence_status, department, year, amount, contract_on, contract_period,
      started_on, ended_on, category, note, owner_email)
    select record_key, title, client, issuer, evidence_status, department, year, amount, contract_on, contract_period,
      started_on, ended_on, category, note, owner_email
    from jsonb_populate_recordset(null::public.p2_performance, rows) order by record_key
    on conflict (record_key) do update set title = excluded.title, client = excluded.client,
      issuer = excluded.issuer, evidence_status = excluded.evidence_status, department = excluded.department,
      year = excluded.year, amount = excluded.amount, contract_on = excluded.contract_on,
      contract_period = excluded.contract_period, started_on = excluded.started_on,
      ended_on = excluded.ended_on, category = excluded.category,
      note = excluded.note, owner_email = excluded.owner_email;
  else raise invalid_parameter_value;
  end if;
  get diagnostics applied = row_count;
  return applied;
end;
$$;
revoke execute on function public.p2_session(), public.p2_change_access(uuid, text, text), public.p2_import(text, jsonb)
  from public, anon, authenticated;
grant execute on function public.p2_session(), public.p2_change_access(uuid, text, text), public.p2_import(text, jsonb)
  to authenticated;

-- Close client access to the retired portal's tables while preserving their contents and policies.
do $$
declare legacy text;
begin
  foreach legacy in array array[
    'ax_profiles', 'ax_staff', 'ax_performances', 'ax_participations', 'ax_bids',
    'ax_template_mappings', 'ax_generations', 'ax_audit_events'
  ] loop
    if to_regclass('public.' || legacy) is not null then
      execute format('revoke all on table public.%I from public, anon, authenticated', legacy);
    end if;
  end loop;
end;
$$;

commit;
