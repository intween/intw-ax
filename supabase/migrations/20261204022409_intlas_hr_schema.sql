-- INTLAS 인사 정보: 새 고유키(사번 person_key), 출입번호, 연락처·인사 메모, 주민번호 암호화 보관.
-- 주민번호는 Vault 키로 pgcrypto 암호화해 p2_private에만 둔다(API로 직접 읽을 수 없음). 원문 보기는 Owner만, 볼 때마다 활동 기록.
-- 실제 인사 데이터는 이 파일에 없다(구글 시트 ★2026_인적사항에서 운영 DB로 직접 반영).
begin;

alter table public.p2_people add column person_key text unique check (person_key ~ '^INTW-[0-9]{4}$');

alter table public.p2_people_private add column phone text check (char_length(phone) <= 40);
alter table public.p2_people_private add column hr_note text check (char_length(hr_note) <= 1000);

create table public.p2_access_cards (
  access_no text primary key check (access_no ~ '^[0-9]{4}$'),
  employee_id text references public.p2_people(employee_id) on update cascade on delete set null,
  holder_name text not null check (char_length(holder_name) between 1 and 60),
  title text check (char_length(title) <= 60),
  department text check (char_length(department) <= 120),
  note text check (char_length(note) <= 300),
  registered boolean not null default false,
  updated_at timestamptz not null default now()
);
create index p2_access_cards_person on public.p2_access_cards (employee_id);
alter table public.p2_access_cards enable row level security;
revoke all on public.p2_access_cards from public, anon, authenticated;
grant select, insert, update, delete on public.p2_access_cards to authenticated;
create policy p2_access_cards_read on public.p2_access_cards for select to authenticated using ((select p2_private.is_active()));
create policy p2_access_cards_insert on public.p2_access_cards for insert to authenticated with check ((select p2_private.is_manager()));
create policy p2_access_cards_update on public.p2_access_cards for update to authenticated using ((select p2_private.is_manager())) with check ((select p2_private.is_manager()));
create policy p2_access_cards_delete on public.p2_access_cards for delete to authenticated using ((select p2_private.is_manager()));

select vault.create_secret(encode(extensions.gen_random_bytes(32), 'base64'), 'p2_rrn_key', 'INTLAS 주민번호 암호화 키');

create table p2_private.rrn (
  employee_id text primary key references public.p2_people(employee_id) on update cascade on delete cascade,
  rrn_enc bytea not null,
  masked text not null check (masked ~ '^[0-9]{6}-([0-9]\*{6}|\*{7})$'),
  complete boolean not null,
  updated_at timestamptz not null default now()
);
revoke all on p2_private.rrn from public, anon, authenticated;

create function p2_private.rrn_key() returns text
language sql stable security definer set search_path = '' as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'p2_rrn_key' limit 1;
$$;
revoke execute on function p2_private.rrn_key() from public, anon, authenticated;

create function p2_private.rrn_mask(p text) returns text language sql immutable set search_path = '' as $$
  select case when length(regexp_replace(p, '[^0-9]', '', 'g')) >= 7
    then substr(regexp_replace(p, '[^0-9]', '', 'g'), 1, 6) || '-' || substr(regexp_replace(p, '[^0-9]', '', 'g'), 7, 1) || '******'
    else substr(regexp_replace(p, '[^0-9]', '', 'g'), 1, 6) || '-*******' end;
$$;

create function public.p2_set_rrn(p_employee_id text, p_rrn text) returns text
language plpgsql security definer set search_path = '' as $$
declare v text := regexp_replace(coalesce(p_rrn, ''), '\s', '', 'g');
begin
  if p2_private.access_level() <> 'owner' then raise insufficient_privilege; end if;
  if v !~ '^[0-9]{6}-?([0-9]{7})?$' then raise invalid_parameter_value using message = '주민번호 형식을 확인해 주세요.'; end if;
  if not exists (select 1 from public.p2_people where employee_id = p_employee_id) then raise no_data_found; end if;
  insert into p2_private.rrn (employee_id, rrn_enc, masked, complete, updated_at)
  values (p_employee_id, extensions.pgp_sym_encrypt(v, p2_private.rrn_key()), p2_private.rrn_mask(v), length(regexp_replace(v, '[^0-9]', '', 'g')) = 13, now())
  on conflict (employee_id) do update set rrn_enc = excluded.rrn_enc, masked = excluded.masked, complete = excluded.complete, updated_at = now();
  insert into public.p2_activity_log (action, label, detail) values ('rrn.update', '주민번호 저장', jsonb_build_object('employee_id', p_employee_id));
  return p2_private.rrn_mask(v);
end; $$;

create function public.p2_reveal_rrn(p_employee_id text) returns text
language plpgsql security definer set search_path = '' as $$
declare v text;
begin
  if p2_private.access_level() <> 'owner' then raise insufficient_privilege; end if;
  select extensions.pgp_sym_decrypt(rrn_enc, p2_private.rrn_key()) into v from p2_private.rrn where employee_id = p_employee_id;
  if v is null then return null; end if;
  insert into public.p2_activity_log (action, label, detail) values ('rrn.reveal', '주민번호 원문 보기', jsonb_build_object('employee_id', p_employee_id));
  return v;
end; $$;

create function public.p2_rrn_masked() returns table (employee_id text, masked text, complete boolean, updated_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not p2_private.is_manager() then raise insufficient_privilege; end if;
  return query select r.employee_id, r.masked, r.complete, r.updated_at from p2_private.rrn r;
end; $$;

revoke execute on function public.p2_set_rrn(text, text), public.p2_reveal_rrn(text), public.p2_rrn_masked() from public, anon;
grant execute on function public.p2_set_rrn(text, text), public.p2_reveal_rrn(text), public.p2_rrn_masked() to authenticated;
commit;
