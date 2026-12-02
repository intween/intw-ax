begin;

alter table public.p2_performance
  alter column title drop not null,
  drop constraint p2_performance_amount_check,
  add constraint p2_performance_amount_length check (length(amount) <= 160),
  add column contract_date_note text check (length(contract_date_note) <= 120),
  add constraint p2_performance_title_or_evidence check (
    title is not null or nullif(btrim(note), '') is not null or
    nullif(btrim(client), '') is not null or nullif(btrim(issuer), '') is not null or
    contract_on is not null or nullif(btrim(contract_period), '') is not null
  );

create or replace function public.p2_import(target text, rows jsonb) returns integer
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
    insert into public.p2_performance (record_key, title, client, issuer, evidence_status, department, year, amount, contract_on, contract_date_note, contract_period,
      started_on, ended_on, category, note, owner_email)
    select record_key, title, client, issuer, evidence_status, department, year, amount, contract_on, contract_date_note, contract_period,
      started_on, ended_on, category, note, owner_email
    from jsonb_populate_recordset(null::public.p2_performance, rows) order by record_key
    on conflict (record_key) do update set title = excluded.title, client = excluded.client,
      issuer = excluded.issuer, evidence_status = excluded.evidence_status, department = excluded.department,
      year = excluded.year, amount = excluded.amount, contract_on = excluded.contract_on,
      contract_date_note = excluded.contract_date_note,
      contract_period = excluded.contract_period, started_on = excluded.started_on,
      ended_on = excluded.ended_on, category = excluded.category,
      note = excluded.note, owner_email = excluded.owner_email;
  else raise invalid_parameter_value;
  end if;
  get diagnostics applied = row_count;
  return applied;
end;
$$;
commit;
