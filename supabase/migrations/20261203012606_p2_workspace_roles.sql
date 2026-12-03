begin;

create table p2_private.role_overrides (
  email text primary key check (length(email) <= 254 and email = lower(email)),
  assigned_role text not null check (assigned_role in ('owner', 'editor_all', 'member', 'pending')),
  updated_at timestamptz not null default now()
);
alter table p2_private.role_overrides enable row level security;
revoke all on p2_private.role_overrides from public, anon, authenticated;

create function p2_private.effective_role(address text, legacy_decision text) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select assigned_role from p2_private.role_overrides where email = address),
    case
      when exists (select 1 from p2_private.owner_emails where digest = encode(sha256(convert_to(address, 'UTF8')), 'hex')) then 'owner'
      when legacy_decision in ('editor_all', 'member') then legacy_decision
      when address ~ '^[^@[:space:]]+@intw[.]co[.]kr$' then 'editor'
      else 'pending'
    end);
$$;
revoke all on function p2_private.effective_role(text,text) from public, anon, authenticated;

create or replace function p2_private.access_level() returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  verified text := p2_private.verified_email();
  saved_decision text;
begin
  if verified is null then return 'unverified'; end if;
  select decision into saved_decision from public.p2_accounts
    where user_id = auth.uid() and email = verified;
  return p2_private.effective_role(verified, saved_decision);
end;
$$;

create function p2_private.list_workspace_roles(group_role text, offset_rows integer)
returns table (email text, display_name text, account_role text, registered boolean, total bigint)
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
  )
  select k.email, k.display_name, k.account_role, k.registered, count(*) over()
  from known k
  where (case when k.account_role = 'editor_all' then 'editor' else k.account_role end) = group_role
  order by k.email limit 50 offset offset_rows;
end;
$$;

create function p2_private.set_workspace_role(address text, new_role text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  -- Serialize role edits and recheck ownership after acquiring the lock.
  perform pg_advisory_xact_lock(25112026, 2);
  if p2_private.access_level() <> 'owner' then raise insufficient_privilege; end if;
  if address is null or address = p2_private.verified_email()
    or new_role is null or new_role not in ('owner','editor_all','member','pending') then
    raise invalid_parameter_value;
  end if;
  if not exists (
    select 1 from public.p2_accounts a join auth.users u on u.id = a.user_id
    where a.email = address and lower(u.email) = address
  ) and not exists (select 1 from p2_private.role_overrides where email = address) then return false; end if;
  insert into p2_private.role_overrides(email,assigned_role) values (address,new_role)
  on conflict (email) do update set assigned_role = excluded.assigned_role, updated_at = now();
  return true;
end;
$$;

create function public.p2_list_workspace_roles(group_role text, offset_rows integer)
returns table (email text, display_name text, account_role text, registered boolean, total bigint)
language sql security invoker set search_path = '' as $$
  select * from p2_private.list_workspace_roles(group_role,offset_rows);
$$;
create function public.p2_set_workspace_role(address text,new_role text) returns boolean
language sql security invoker set search_path = '' as $$
  select p2_private.set_workspace_role(address,new_role);
$$;

revoke execute on function p2_private.list_workspace_roles(text,integer), p2_private.set_workspace_role(text,text),
  public.p2_list_workspace_roles(text,integer), public.p2_set_workspace_role(text,text)
  from public, anon, authenticated;
grant execute on function p2_private.list_workspace_roles(text,integer), p2_private.set_workspace_role(text,text),
  public.p2_list_workspace_roles(text,integer), public.p2_set_workspace_role(text,text) to authenticated;

alter policy p2_people_read on public.p2_people using (
  (select p2_private.access_level()) in ('owner', 'editor_all')
  or ((select p2_private.access_level()) in ('editor', 'member')
    and email = (select p2_private.verified_email()))
);

commit;
