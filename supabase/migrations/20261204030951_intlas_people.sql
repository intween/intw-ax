-- INTLAS 인력 기능: 구성원 목록(공개 항목만), 본인 프로필 수정, 경력·자격 기록, 프로필 사진(1MB, 비공개), 조직도 순서 저장.
-- 적용 전 확인: p2_parity(is_manager/is_active/verified_email)와 20261204022409_intlas_hr_schema / 022723_intlas_hr_keys(person_key, p2_access_cards)가 먼저 적용되어 있어야 한다.
-- 감독자(supervisor)가 이름의 xxxx 를 실제 타임스탬프로 바꿔 적용한다. 주민번호 RPC·출입번호·사번은 hr 마이그레이션에 있다.
begin;

-- ── 1) 명부에 연락처·사진·조직도 순서 ──────────────────────────────────
alter table public.p2_people
  add column if not exists phone text check (phone is null or char_length(phone) <= 40),
  add column if not exists photo_path text check (photo_path is null or char_length(photo_path) <= 120),
  add column if not exists sort_order integer check (sort_order is null or sort_order between 0 and 100000);

-- 연락처는 p2_people.phone 한 곳만 쓴다: 비공개 표의 phone 을 옮기고 지운다.
do $$ begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'p2_people_private' and column_name = 'phone') then
    update public.p2_people p set phone = pr.phone from public.p2_people_private pr
      where pr.employee_id = p.employee_id and p.phone is null and pr.phone is not null;
    alter table public.p2_people_private drop column phone;
  end if;
end $$;

-- ── 2) 본인 확인 도우미 ────────────────────────────────────────────────
create or replace function p2_private.owns_person(person text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.p2_people p
    where p.employee_id = person and p.email is not null and p.email = p2_private.verified_email());
$$;
-- 프로필 사진 보관 이름은 'p_' + md5(관리번호) + '.jpg' 로 고정한다. 서버(앱)도 같은 규칙을 쓴다.
create or replace function p2_private.photo_name(person text) returns text
language sql immutable set search_path = '' as $$ select 'p_' || md5(person) || '.jpg' $$;
-- 재직 중인 사람인가(동료 프로필 공개 범위 판단용)
create or replace function p2_private.is_current(person text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.p2_people p where p.employee_id = person and p.employment_status = '재직');
$$;
revoke execute on function p2_private.owns_person(text), p2_private.photo_name(text), p2_private.is_current(text) from public, anon, authenticated;
grant execute on function p2_private.owns_person(text), p2_private.photo_name(text), p2_private.is_current(text) to authenticated;

-- ── 3) 경력·자격·교육·수상 기록 ────────────────────────────────────────
create table public.p2_people_career (
  id bigint generated always as identity primary key,
  employee_id text not null references public.p2_people(employee_id) on delete cascade on update cascade,
  kind text not null check (kind in ('경력', '자격', '교육', '수상', '기타')),
  title text not null check (char_length(btrim(title)) between 1 and 200),
  organization text check (char_length(organization) <= 160),
  period_text text check (char_length(period_text) <= 80),
  note text check (char_length(note) <= 500),
  sort_order integer not null default 0 check (sort_order between 0 and 100000),
  updated_at timestamptz not null default now()
);
create index p2_people_career_person on public.p2_people_career (employee_id, kind, sort_order);
alter table public.p2_people_career enable row level security;
revoke all on public.p2_people_career from public, anon, authenticated;
grant select, insert, update, delete on public.p2_people_career to authenticated;
grant usage on sequence public.p2_people_career_id_seq to authenticated;
-- 읽기: 활동 사용자는 재직 동료의 경력·자격까지(업무 프로필). 퇴사자 기록은 관리자만. 쓰기는 본인·관리자.
create policy p2_people_career_select on public.p2_people_career for select to authenticated
  using ((select p2_private.is_manager()) or (select p2_private.owns_person(employee_id))
    or ((select p2_private.is_active()) and (select p2_private.is_current(employee_id))));
create policy p2_people_career_insert on public.p2_people_career for insert to authenticated
  with check ((select p2_private.is_manager()) or (select p2_private.owns_person(employee_id)));
create policy p2_people_career_update on public.p2_people_career for update to authenticated
  using ((select p2_private.is_manager()) or (select p2_private.owns_person(employee_id)))
  with check ((select p2_private.is_manager()) or (select p2_private.owns_person(employee_id)));
create policy p2_people_career_delete on public.p2_people_career for delete to authenticated
  using ((select p2_private.is_manager()) or (select p2_private.owns_person(employee_id)));

-- ── 4) 구성원 목록·업무 프로필: 활동 사용자는 재직 동료의 '업무 항목' 전체를 본다 ──
-- 명부 표(p2_people)는 본인·관리자만 읽는다(RLS 그대로). 업무 프로필은 아래 함수로만 넓게 열린다.
-- 생년월일·성별·주소·개인 이메일·인사 메모·주민번호(p2_people_private, p2_private.rrn)는 열리지 않는다. 퇴사자는 관리자에게만.
create or replace function p2_private.directory() returns table (
  employee_id text, person_key text, name text, department text, "position" text, work_type text, employment_status text,
  email text, phone text, photo_path text, sort_order integer, hired_on date, left_on date, employment_period text,
  education_school text, education_major text, education_degree text, education_graduated text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not p2_private.is_active() then raise insufficient_privilege; end if;
  return query
  select p.employee_id, p.person_key, p.name, p.department, p.position, p.work_type, p.employment_status,
    p.email, p.phone, p.photo_path, p.sort_order, p.hired_on, p.left_on, p.employment_period,
    p.education_school, p.education_major, p.education_degree, p.education_graduated
  from public.p2_people p
  where p.employment_status = '재직' or p2_private.is_manager()
  order by p.department nulls last, p.sort_order nulls last, p.name;
end;
$$;
create or replace function public.p2_directory() returns table (
  employee_id text, person_key text, name text, department text, "position" text, work_type text, employment_status text,
  email text, phone text, photo_path text, sort_order integer, hired_on date, left_on date, employment_period text,
  education_school text, education_major text, education_degree text, education_graduated text)
language sql stable security invoker set search_path = '' as $$ select * from p2_private.directory() $$;
revoke execute on function p2_private.directory(), public.p2_directory() from public, anon, authenticated;
grant execute on function p2_private.directory(), public.p2_directory() to authenticated;

-- 동료의 담당 실적(실적 표는 본인 것만 읽히므로 함수로 열되 표시 항목만, 재직자만·퇴사자는 관리자만)
create or replace function p2_private.person_performance(person text) returns table (
  record_key text, title text, client text, year text, category text, contract_period text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not p2_private.is_active() then raise insufficient_privilege; end if;
  if not (p2_private.is_manager() or p2_private.is_current(person)) then return; end if;
  return query
  select f.record_key, f.title, coalesce(nullif(f.client, ''), f.issuer), f.year, f.category, f.contract_period
  from public.p2_performance f join public.p2_people p on lower(f.owner_email) = p.email
  where p.employee_id = person order by f.year desc nulls last, f.record_key limit 200;
end;
$$;
create or replace function public.p2_person_performance(p_employee_id text) returns table (
  record_key text, title text, client text, year text, category text, contract_period text)
language sql stable security invoker set search_path = '' as $$ select * from p2_private.person_performance(p_employee_id) $$;
revoke execute on function p2_private.person_performance(text), public.p2_person_performance(text) from public, anon, authenticated;
grant execute on function p2_private.person_performance(text), public.p2_person_performance(text) to authenticated;

-- ── 5) 본인 프로필 수정: 연락처·학력·사진만. 이름·소속·직위는 기획실/인사팀·Owner만 바꾼다 ──
create or replace function p2_private.update_own_profile(person text, patch jsonb) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  allowed constant text[] := array['phone', 'education_school', 'education_major', 'education_degree', 'education_graduated', 'photo_path'];
  k text;
begin
  if not p2_private.owns_person(person) then raise insufficient_privilege; end if;
  if patch is null or jsonb_typeof(patch) <> 'object' then raise invalid_parameter_value; end if;
  for k in select jsonb_object_keys(patch) loop
    if not (k = any (allowed)) then raise invalid_parameter_value using message = 'field not editable: ' || k; end if;
  end loop;
  if patch ? 'photo_path' and patch->>'photo_path' is not null and patch->>'photo_path' <> p2_private.photo_name(person) then
    raise invalid_parameter_value using message = 'photo_path';
  end if;
  update public.p2_people p set
    phone = case when patch ? 'phone' then nullif(btrim(patch->>'phone'), '') else p.phone end,
    education_school = case when patch ? 'education_school' then nullif(btrim(patch->>'education_school'), '') else p.education_school end,
    education_major = case when patch ? 'education_major' then nullif(btrim(patch->>'education_major'), '') else p.education_major end,
    education_degree = case when patch ? 'education_degree' then nullif(btrim(patch->>'education_degree'), '') else p.education_degree end,
    education_graduated = case when patch ? 'education_graduated' then nullif(btrim(patch->>'education_graduated'), '') else p.education_graduated end,
    photo_path = case when patch ? 'photo_path' then patch->>'photo_path' else p.photo_path end
  where p.employee_id = person;
  return found;
end;
$$;
create or replace function public.p2_update_own_profile(person text, patch jsonb) returns boolean
language sql security invoker set search_path = '' as $$ select p2_private.update_own_profile(person, patch) $$;
revoke execute on function p2_private.update_own_profile(text, jsonb), public.p2_update_own_profile(text, jsonb) from public, anon, authenticated;
grant execute on function p2_private.update_own_profile(text, jsonb), public.p2_update_own_profile(text, jsonb) to authenticated;

-- ── 6) 조직도 이동·순서 저장(관리자) ───────────────────────────────────
create or replace function public.p2_reorder_people(moves jsonb) returns integer
language plpgsql security invoker set search_path = '' as $$
declare changed integer;
begin
  if not p2_private.is_manager() then raise insufficient_privilege; end if;
  if moves is null or jsonb_typeof(moves) <> 'array' or jsonb_array_length(moves) > 500 then raise invalid_parameter_value; end if;
  update public.p2_people p set department = nullif(btrim(m.department), ''), sort_order = m.sort_order
  from jsonb_to_recordset(moves) as m(employee_id text, department text, sort_order integer)
  where p.employee_id = m.employee_id and (m.department is null or char_length(m.department) <= 120);
  get diagnostics changed = row_count;
  return changed;
end;
$$;
revoke execute on function public.p2_reorder_people(jsonb) from public, anon, authenticated;
grant execute on function public.p2_reorder_people(jsonb) to authenticated;

-- ── 7) 프로필 사진 보관함(비공개, 1MB, JPEG) ───────────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('p2-profile-photos', 'p2-profile-photos', false, 1048576, array['image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = 1048576, allowed_mime_types = array['image/jpeg'];

create policy p2_photos_select on storage.objects for select to authenticated
  using (bucket_id = 'p2-profile-photos' and (select p2_private.is_active()));
create policy p2_photos_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'p2-profile-photos' and ((select p2_private.is_manager()) or exists (
    select 1 from public.p2_people p where p2_private.owns_person(p.employee_id) and storage.objects.name = p2_private.photo_name(p.employee_id))));
create policy p2_photos_update on storage.objects for update to authenticated
  using (bucket_id = 'p2-profile-photos' and ((select p2_private.is_manager()) or exists (
    select 1 from public.p2_people p where p2_private.owns_person(p.employee_id) and storage.objects.name = p2_private.photo_name(p.employee_id))))
  with check (bucket_id = 'p2-profile-photos' and ((select p2_private.is_manager()) or exists (
    select 1 from public.p2_people p where p2_private.owns_person(p.employee_id) and storage.objects.name = p2_private.photo_name(p.employee_id))));
create policy p2_photos_delete on storage.objects for delete to authenticated
  using (bucket_id = 'p2-profile-photos' and ((select p2_private.is_manager()) or exists (
    select 1 from public.p2_people p where p2_private.owns_person(p.employee_id) and storage.objects.name = p2_private.photo_name(p.employee_id))));

commit;
