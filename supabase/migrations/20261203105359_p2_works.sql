-- 내 작업함: 제안서 도구에서 열거나 만든 파일(제안요청서 HWPX 변환본, 채운 서식, 세부계획안)을 이어서 쓰도록 보관한다.
-- 파일은 비공개 버킷 p2-works의 <사용자 id>/ 폴더에 둔다. 본인 것은 본인만, 전체는 Owner만 본다.
begin;

insert into storage.buckets (id, name, public, file_size_limit)
values ('p2-works', 'p2-works', false, 52428800)
on conflict (id) do update set public = false, file_size_limit = 52428800;

create policy p2_works_obj_select on storage.objects for select to authenticated
  using (bucket_id = 'p2-works' and ((storage.foldername(name))[1] = (select auth.uid())::text or (select p2_private.access_level()) = 'owner'));
create policy p2_works_obj_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'p2-works' and (storage.foldername(name))[1] = (select auth.uid())::text and (select p2_private.is_active()));
create policy p2_works_obj_delete on storage.objects for delete to authenticated
  using (bucket_id = 'p2-works' and ((storage.foldername(name))[1] = (select auth.uid())::text or (select p2_private.access_level()) = 'owner'));

create table public.p2_works (
  id text primary key check (id ~ '^[a-z0-9-]{6,40}$'),
  kind text not null check (kind in ('rfp', 'form', 'plan')),
  name text not null check (char_length(name) between 1 and 160),
  note text check (char_length(note) <= 300),
  path text not null unique check (path ~ '^[0-9a-f-]{36}/[a-z0-9-]+\.(hwp|hwpx|pdf)$'),
  size bigint not null check (size between 1 and 52428800),
  user_id uuid not null default auth.uid(),
  user_email text not null default p2_private.verified_email(),
  created_at timestamptz not null default now()
);
create index p2_works_user_time on public.p2_works (user_id, created_at desc);
alter table public.p2_works enable row level security;
revoke all on public.p2_works from public, anon, authenticated;
grant select, insert, delete on public.p2_works to authenticated;
create policy p2_works_read on public.p2_works for select to authenticated
  using (user_id = (select auth.uid()) or (select p2_private.access_level()) = 'owner');
create policy p2_works_insert on public.p2_works for insert to authenticated
  with check ((select p2_private.is_active()) and user_id = (select auth.uid())
    and user_email = (select p2_private.verified_email()) and path like (select auth.uid())::text || '/%');
create policy p2_works_delete on public.p2_works for delete to authenticated
  using (user_id = (select auth.uid()) or (select p2_private.access_level()) = 'owner');
commit;
