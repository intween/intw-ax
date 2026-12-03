-- 내 작업함 팀 전체 공유: 활성 구성원은 모두의 작업을 읽고 이어 쓴다. 지우기는 만든 사람과 Owner만.
-- 만든 사람 이름은 저장할 때 남긴다(인력 명부 이름, 없으면 로그인 계정 표시 이름).
begin;

create function p2_private.my_display_name() returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select p.name from public.p2_people p where lower(p.email) = p2_private.verified_email() and p.name is not null limit 1),
    (select a.display_name from public.p2_accounts a where a.email = p2_private.verified_email() limit 1),
    split_part(p2_private.verified_email(), '@', 1));
$$;
revoke execute on function p2_private.my_display_name() from public, anon;
grant execute on function p2_private.my_display_name() to authenticated;

alter table public.p2_works add column user_name text check (char_length(user_name) <= 80);
alter table public.p2_works alter column user_name set default p2_private.my_display_name();
update public.p2_works w set user_name = coalesce(
  (select p.name from public.p2_people p where lower(p.email) = w.user_email and p.name is not null limit 1),
  (select a.display_name from public.p2_accounts a where a.email = w.user_email limit 1),
  split_part(w.user_email, '@', 1));

drop policy p2_works_read on public.p2_works;
create policy p2_works_read on public.p2_works for select to authenticated
  using ((select p2_private.is_active()));

drop policy p2_works_obj_select on storage.objects;
create policy p2_works_obj_select on storage.objects for select to authenticated
  using (bucket_id = 'p2-works' and (select p2_private.is_active()));
commit;
