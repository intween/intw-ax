-- 예시 문서 목록(표시 이름·종류·크기). 파일은 p2-samples 버킷에 있다. Storage의 manifest.json은 읽기 캐시로 목록이 어긋나 표로 옮긴다.
begin;
create table public.p2_samples (
  id text primary key check (id ~ '^[a-z0-9-]{6,40}$'),
  kind text not null check (kind in ('rfp', 'plan')),
  name text not null check (length(name) between 1 and 120),
  path text not null unique check (path ~ '^(rfp|plan)/[a-z0-9-]+\.(hwp|hwpx|pdf)$'),
  size bigint not null check (size between 0 and 52428800),
  added_at timestamptz not null default now()
);
alter table public.p2_samples enable row level security;
revoke all on public.p2_samples from public, anon, authenticated;
grant select, insert, delete on public.p2_samples to authenticated;
create policy p2_samples_read on public.p2_samples for select to authenticated
  using ((select p2_private.access_level()) in ('owner', 'editor_all', 'editor', 'member'));
create policy p2_samples_insert on public.p2_samples for insert to authenticated
  with check ((select p2_private.access_level()) = 'owner');
create policy p2_samples_delete on public.p2_samples for delete to authenticated
  using ((select p2_private.access_level()) = 'owner');
commit;
