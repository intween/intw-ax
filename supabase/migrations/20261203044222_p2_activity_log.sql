-- 사용자 활동 기록(내려받기·발급·반영 등). 본인 기록은 본인만, 전체 기록은 Owner만 본다. 고치거나 지울 수 없다.
-- 개인 값(주민번호·주소 등)은 남기지 않고, 무엇을 몇 건 어떤 형식으로 받았는지만 남긴다.
create table public.p2_activity_log (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  user_email text not null default p2_private.verified_email() check (char_length(user_email) between 3 and 254),
  action text not null check (action ~ '^[a-z]+(\.[a-z_]+)+$' and char_length(action) <= 60),
  label text not null check (char_length(label) between 1 and 200),
  file_name text check (char_length(file_name) <= 200),
  format text check (format in ('hwpx', 'hwp', 'pdf', 'xlsx', 'pptx', 'zip')),
  detail jsonb not null default '{}'::jsonb check (jsonb_typeof(detail) = 'object' and pg_column_size(detail) <= 4000)
);
create index p2_activity_log_user_time on public.p2_activity_log (user_email, created_at desc);
create index p2_activity_log_time on public.p2_activity_log (created_at desc);
alter table public.p2_activity_log enable row level security;
revoke all on public.p2_activity_log from anon, authenticated;
grant select, insert on public.p2_activity_log to authenticated;
grant usage on sequence public.p2_activity_log_id_seq to authenticated;
create policy p2_activity_log_insert on public.p2_activity_log for insert to authenticated
  with check ((select p2_private.is_active()) and user_email = (select p2_private.verified_email()));
create policy p2_activity_log_select on public.p2_activity_log for select to authenticated
  using (user_email = (select p2_private.verified_email()) or (select p2_private.access_level()) = 'owner');

-- Owner 화면 왼쪽 목록: 사용자별 건수·최근 활동·이름. 호출자 권한으로 읽으므로 Owner가 아니면 본인 한 줄만 나온다.
create function public.p2_activity_users(p_since timestamptz default null) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('email', u.user_email, 'name', p.name, 'count', u.n, 'downloads', u.d, 'last_at', u.last_at)
    order by u.last_at desc), '[]'::jsonb)
  from (select user_email, count(*) n, count(*) filter (where format is not null) d, max(created_at) last_at
        from public.p2_activity_log where p_since is null or created_at >= p_since group by user_email) u
  left join lateral (select name from public.p2_people where lower(email) = u.user_email limit 1) p on true;
$$;
revoke execute on function public.p2_activity_users(timestamptz) from public, anon;
grant execute on function public.p2_activity_users(timestamptz) to authenticated;
