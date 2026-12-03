-- 화면 표시 설정(한 행). 기록은 계속 남기고 화면에서만 숨긴다. 읽기는 활성 사용자, 변경은 Owner만.
create table public.p2_display_settings (
  id boolean primary key default true check (id),
  show_certificate_history boolean not null default true,
  show_activity boolean not null default true,
  updated_at timestamptz not null default now()
);
insert into public.p2_display_settings (id) values (true);
alter table public.p2_display_settings enable row level security;
revoke all on public.p2_display_settings from anon;
grant select, update on public.p2_display_settings to authenticated;
create policy p2_display_settings_read on public.p2_display_settings for select to authenticated using ((select p2_private.is_active()));
create policy p2_display_settings_update on public.p2_display_settings for update to authenticated
  using ((select p2_private.access_level()) = 'owner') with check ((select p2_private.access_level()) = 'owner');
