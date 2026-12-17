-- 의견 보내기 + 긴급(Urgent) 자동 개선 + 관리자 연동 키.
-- · 의견: 본인 것만 보이고, Owner·기획실/인사팀(관리자)은 전부 본다. 화면 캡처는 비공개 저장소(p2-feedback).
-- · 긴급 의견은 Supabase Edge Function(feedback-claude)이 Claude로 수정안을 만들고 GitHub에 초안 PR을 연다(자동 병합·배포·DB 적용 없음).
-- · 연동 키(Anthropic·GitHub 등)는 Supabase Vault에 암호화 저장. Owner만 넣고/바꾸고/지울 수 있고, 저장한 값은 아무도 다시 볼 수 없다
--   (마지막 4자리·지문만 보임). 값을 꺼내는 함수는 Edge Function(service_role)만 부를 수 있다.
-- 다시 실행해도 안전하다.

create extension if not exists supabase_vault with schema vault;

-- 1) 의견 표 ------------------------------------------------------------------
create table if not exists public.p2_feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  author_name text,
  author_email text,
  kind text not null default 'idea' check (kind in ('idea','bug','question','praise')),
  message text not null check (char_length(message) between 1 and 2000),
  page text check (page is null or char_length(page) <= 200),
  urgent boolean not null default false,
  screenshot_path text check (screenshot_path is null or screenshot_path ~ '^[0-9a-f-]{36}/[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}$'),
  status text not null default 'new' check (status in ('new','read','done')),
  admin_note text check (admin_note is null or char_length(admin_note) <= 1000),
  claude_status text not null default 'none'
    check (claude_status in ('none','queued','running','answered','pr_running','proposed','pr_open','applied','failed','no_key','limited')),
  claude_summary text check (claude_summary is null or char_length(claude_summary) <= 4000),
  claude_patch text check (claude_patch is null or char_length(claude_patch) <= 60000),
  claude_answer jsonb,
  pr_url text check (pr_url is null or pr_url ~ '^https://github\.com/[A-Za-z0-9._-]+/[A-Za-z0-9._-]+/pull/[0-9]+$'),
  claude_error text check (claude_error is null or char_length(claude_error) <= 1000),
  claude_model text check (claude_model is null or char_length(claude_model) <= 80),
  claude_started_at timestamptz,
  claude_updated_at timestamptz,
  claude_attempts integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists p2_feedback_user_idx on public.p2_feedback (user_id, created_at desc);
create index if not exists p2_feedback_created_idx on public.p2_feedback (created_at desc);
alter table public.p2_feedback enable row level security;

-- 2) 연동 키(값은 Vault에만) ---------------------------------------------------
create or replace function p2_private.api_key_names() returns text[]
language sql immutable set search_path = ''
as $fn$ select array['anthropic_api_key','github_token','github_repo','github_branch','claude_model','claude_effort','send_screenshot','urgent_daily_limit']::text[] $fn$;

create or replace function p2_private.api_key_is_secret(p_name text) returns boolean
language sql immutable set search_path = ''
as $fn$ select p_name in ('anthropic_api_key','github_token') $fn$;

create or replace function p2_private.api_key_problem(p_name text, p_value text) returns text
language plpgsql immutable set search_path = pg_catalog
as $fn$
begin
  if p_name is null or not (p_name = any (p2_private.api_key_names())) then return '지원하지 않는 항목이에요.'; end if;
  if p_value is null or p_value = '' then return '값을 입력해 주세요.'; end if;
  if length(p_value) > 400 or p_value ~ '\s' then return '값에 공백이 있거나 너무 길어요. 복사한 값을 그대로 붙여 넣어 주세요.'; end if;
  if p_name = 'anthropic_api_key' and p_value !~ '^sk-ant-[A-Za-z0-9_-]{20,255}$' then return 'Anthropic 키는 sk-ant- 로 시작해요.'; end if;
  if p_name = 'github_token' and p_value !~ '^(ghp_[A-Za-z0-9]{30,100}|github_pat_[A-Za-z0-9_]{30,255})$' then return 'GitHub 토큰은 ghp_ 또는 github_pat_ 로 시작해요.'; end if;
  if p_name = 'github_repo' and p_value !~ '^[A-Za-z0-9._-]{1,100}/[A-Za-z0-9._-]{1,100}$' then return '저장소는 소유자/이름 형식이에요(예: khkimintw/intw-ax).'; end if;
  if p_name = 'github_branch' and p_value !~ '^[A-Za-z0-9._/-]{1,100}$' then return '브랜치 이름을 확인해 주세요(예: main).'; end if;
  if p_name = 'claude_model' and p_value !~ '^claude-[a-z0-9.-]{2,60}$' then return '모델 이름은 claude- 로 시작해요(예: claude-opus-5-5).'; end if;
  if p_name = 'claude_effort' and p_value not in ('low','medium','high') then return 'low · medium · high 중 하나예요.'; end if;
  if p_name = 'send_screenshot' and p_value not in ('on','off') then return 'on 또는 off 예요.'; end if;
  if p_name = 'urgent_daily_limit' and p_value !~ '^([0-9]|[1-4][0-9]|50)$' then return '0~50 사이 숫자예요.'; end if;
  return null;
end $fn$;

create table if not exists p2_private.api_key_meta (
  name text primary key check (name = any (p2_private.api_key_names())),
  vault_id uuid not null,
  last4 text check (last4 is null or char_length(last4) <= 4),
  display text check (display is null or char_length(display) <= 120),
  fingerprint text check (fingerprint is null or fingerprint ~ '^[0-9a-f]{12}$'),
  set_by uuid,
  set_by_name text,
  set_at timestamptz not null default now(),
  last_used_at timestamptz,
  last_error text check (last_error is null or char_length(last_error) <= 300),
  last_error_at timestamptz,
  last_check_at timestamptz,
  last_check_ok boolean
);
create table if not exists p2_private.api_key_events (
  id bigint generated always as identity primary key,
  name text not null,
  action text not null check (action in ('set','clear','check_ok','check_fail')),
  actor_id uuid,
  actor_name text,
  fingerprint text,
  created_at timestamptz not null default now()
);
revoke all on p2_private.api_key_meta, p2_private.api_key_events from public, anon, authenticated;

create or replace function p2_private.api_key_scrub(p_text text) returns text
language sql immutable set search_path = pg_catalog
as $fn$
  select left(regexp_replace(regexp_replace(coalesce(p_text, ''), '(sk-[A-Za-z0-9_-]{6,}|gh[pousr]_[A-Za-z0-9]{6,}|github_pat_[A-Za-z0-9_]{6,})', '***', 'g'), '[[:cntrl:]]', ' ', 'g'), 300)
$fn$;

create or replace function p2_private.assert_owner() returns void
language plpgsql stable security definer set search_path = ''
as $fn$
begin
  if coalesce(p2_private.access_level() = 'owner', false) is not true then
    raise exception '연동 키는 Owner만 관리할 수 있어요.' using errcode = '42501';
  end if;
end $fn$;

-- 값 저장(내부용): Vault에 넣고 상태 기록에는 마지막 4자리·지문만.
create or replace function p2_private.api_key_store(p_name text, p_value text, p_actor uuid, p_actor_name text) returns text
language plpgsql security definer set search_path = pg_catalog, p2_private
as $fn$
declare v text := btrim(coalesce(p_value, '')); problem text; vid uuid; fp text; secret_name text := 'p2_api_key:' || p_name;
begin
  problem := p2_private.api_key_problem(p_name, v);
  if problem is not null then raise exception '%', problem using errcode = '22023'; end if;
  fp := left(encode(sha256(convert_to(v, 'UTF8')), 'hex'), 12);
  select vault_id into vid from p2_private.api_key_meta where name = p_name;
  if vid is null or not exists (select 1 from vault.secrets where id = vid) then
    select id into vid from vault.secrets where name = secret_name;
  end if;
  if vid is null then vid := vault.create_secret(v, secret_name, 'INTLAS 관리자 > 연동 키 (' || p_name || ')');
  else perform vault.update_secret(vid, v); end if;
  insert into p2_private.api_key_meta as m (name, vault_id, last4, display, fingerprint, set_by, set_by_name, set_at)
  values (p_name, vid, case when p2_private.api_key_is_secret(p_name) then right(v, 4) end,
          case when p2_private.api_key_is_secret(p_name) then null else v end, fp, p_actor, left(p_actor_name, 80), now())
  on conflict (name) do update set vault_id = excluded.vault_id, last4 = excluded.last4, display = excluded.display,
    fingerprint = excluded.fingerprint, set_by = excluded.set_by, set_by_name = excluded.set_by_name, set_at = now(),
    last_used_at = null, last_error = null, last_error_at = null, last_check_at = null, last_check_ok = null;
  insert into p2_private.api_key_events (name, action, actor_id, actor_name, fingerprint) values (p_name, 'set', p_actor, left(p_actor_name, 80), fp);
  return fp;
end $fn$;
revoke all on function p2_private.api_key_store(text, text, uuid, text) from public, anon, authenticated;

-- 기본값(비밀 아님): 저장소·브랜치·모델·노력도·캡처 전송·하루 한도. 이미 있으면 그대로 둔다.
do $do$
declare d record;
begin
  for d in select * from (values ('github_repo','khkimintw/intw-ax'), ('github_branch','main'), ('claude_model','claude-opus-5-5'),
                                 ('claude_effort','low'), ('send_screenshot','off'), ('urgent_daily_limit','5')) as t(name, value) loop
    if not exists (select 1 from p2_private.api_key_meta where name = d.name) then
      perform p2_private.api_key_store(d.name, d.value, null, '기본값');
    end if;
  end loop;
end $do$;

-- Owner: 상태 보기(값은 절대 돌려주지 않음)
create or replace function public.p2_api_key_status() returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public, p2_private
as $fn$
begin
  perform p2_private.assert_owner();
  return jsonb_build_object(
    'keys', (select coalesce(jsonb_agg(jsonb_build_object(
        'name', n.name, 'is_set', m.name is not null, 'secret', p2_private.api_key_is_secret(n.name),
        'last4', m.last4, 'display', m.display, 'fingerprint', m.fingerprint,
        'set_by_name', m.set_by_name, 'set_at', m.set_at, 'last_used_at', m.last_used_at,
        'last_error', m.last_error, 'last_error_at', m.last_error_at, 'last_check_at', m.last_check_at, 'last_check_ok', m.last_check_ok
      ) order by n.ord), '[]'::jsonb)
      from unnest(p2_private.api_key_names()) with ordinality as n(name, ord)
      left join p2_private.api_key_meta m on m.name = n.name),
    'events', (select coalesce(jsonb_agg(jsonb_build_object('name', e.name, 'action', e.action, 'actor_name', e.actor_name, 'fingerprint', e.fingerprint, 'created_at', e.created_at) order by e.id desc), '[]'::jsonb)
      from (select * from p2_private.api_key_events order by id desc limit 20) e));
end $fn$;

create or replace function public.p2_api_key_set(p_name text, p_value text) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, p2_private
as $fn$
declare fp text;
begin
  perform p2_private.assert_owner();
  fp := p2_private.api_key_store(p_name, p_value, auth.uid(), p2_private.my_display_name());
  return jsonb_build_object('name', p_name, 'is_set', true, 'fingerprint', fp);
end $fn$;

create or replace function public.p2_api_key_clear(p_name text) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, p2_private
as $fn$
declare vid uuid;
begin
  perform p2_private.assert_owner();
  if p_name is null or not (p_name = any (p2_private.api_key_names())) then raise exception '지원하지 않는 항목이에요.' using errcode = '22023'; end if;
  delete from p2_private.api_key_meta where name = p_name returning vault_id into vid;
  delete from vault.secrets where id = vid or name = 'p2_api_key:' || p_name;
  insert into p2_private.api_key_events (name, action, actor_id, actor_name) values (p_name, 'clear', auth.uid(), left(p2_private.my_display_name(), 80));
  return jsonb_build_object('name', p_name, 'is_set', false);
end $fn$;

-- 3) 의견 넣기 규칙 -------------------------------------------------------------
create or replace function p2_private.feedback_before_insert() returns trigger
language plpgsql security definer set search_path = ''
as $fn$
begin
  new.user_id := auth.uid();
  if new.user_id is null or not p2_private.is_active() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if new.screenshot_path is not null and split_part(new.screenshot_path, '/', 1) <> new.user_id::text then
    raise exception 'FEEDBACK_SCREENSHOT_NOT_OWN' using errcode = '42501';
  end if;
  new.author_name := left(p2_private.my_display_name(), 80);
  new.author_email := left(p2_private.verified_email(), 200);
  new.status := 'new'; new.admin_note := null;
  new.claude_status := case when not new.urgent then 'none'
    when exists (select 1 from p2_private.api_key_meta where name = 'anthropic_api_key') then 'queued' else 'no_key' end;
  new.claude_summary := null; new.claude_patch := null; new.claude_answer := null; new.pr_url := null; new.claude_error := null;
  new.claude_model := null; new.claude_started_at := null; new.claude_attempts := 0;
  new.claude_updated_at := case when new.urgent then now() else null end;
  new.created_at := now(); new.updated_at := now();
  return new;
end $fn$;
drop trigger if exists p2_feedback_before_insert on public.p2_feedback;
create trigger p2_feedback_before_insert before insert on public.p2_feedback
  for each row execute function p2_private.feedback_before_insert();

create or replace function p2_private.feedback_touch() returns trigger
language plpgsql set search_path = ''
as $fn$ begin new.updated_at := now(); return new; end $fn$;
drop trigger if exists p2_feedback_touch on public.p2_feedback;
create trigger p2_feedback_touch before update on public.p2_feedback
  for each row execute function p2_private.feedback_touch();

drop policy if exists p2_feedback_read on public.p2_feedback;
create policy p2_feedback_read on public.p2_feedback for select to authenticated
  using (user_id = (select auth.uid()) or (select p2_private.is_manager()));
drop policy if exists p2_feedback_insert on public.p2_feedback;
create policy p2_feedback_insert on public.p2_feedback for insert to authenticated
  with check ((select p2_private.is_active()));
drop policy if exists p2_feedback_manage on public.p2_feedback;
create policy p2_feedback_manage on public.p2_feedback for update to authenticated
  using ((select p2_private.is_manager())) with check ((select p2_private.is_manager()));
drop policy if exists p2_feedback_delete on public.p2_feedback;
create policy p2_feedback_delete on public.p2_feedback for delete to authenticated
  using ((select p2_private.is_manager()));

revoke all on public.p2_feedback from anon;
revoke insert, update on public.p2_feedback from authenticated;
grant select, delete on public.p2_feedback to authenticated;
grant insert (kind, message, page, urgent, screenshot_path) on public.p2_feedback to authenticated;
grant update (status, admin_note) on public.p2_feedback to authenticated;

-- 4) 화면 캡처 저장소: {계정 id}/shot-….jpg, 비공개 2MB
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('p2-feedback', 'p2-feedback', false, 2097152, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = false, file_size_limit = 2097152, allowed_mime_types = array['image/jpeg','image/png','image/webp'];

drop policy if exists p2_feedback_shots_read on storage.objects;
create policy p2_feedback_shots_read on storage.objects for select to authenticated
  using (bucket_id = 'p2-feedback' and ((storage.foldername(name))[1] = (select auth.uid())::text or (select p2_private.is_manager())));
drop policy if exists p2_feedback_shots_insert on storage.objects;
create policy p2_feedback_shots_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'p2-feedback' and (storage.foldername(name))[1] = (select auth.uid())::text and (select p2_private.is_active()));
drop policy if exists p2_feedback_shots_delete on storage.objects;
create policy p2_feedback_shots_delete on storage.objects for delete to authenticated
  using (bucket_id = 'p2-feedback' and (select p2_private.is_manager()));

-- 5) 자동 개선 작업 ---------------------------------------------------------------
-- 사용자(또는 관리자)가 부른다: 내 긴급 의견(대기) 또는 관리자가 다시 맡기기(p_force). 하루 한도·중복 실행을 본다.
create or replace function public.p2_feedback_claim(p_id uuid, p_force boolean default false) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, p2_private
as $fn$
declare r public.p2_feedback; used integer; lim integer; manager boolean := coalesce(p2_private.is_manager(), false);
begin
  if not coalesce(p2_private.is_active(), false) then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  select * into r from public.p2_feedback where id = p_id for update;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0002'; end if;
  if p_force then
    if not manager then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  elsif r.user_id <> auth.uid() or r.claude_status <> 'queued' then
    return jsonb_build_object('state', 'skipped');
  end if;
  if r.claude_status in ('running','pr_running') and r.claude_updated_at > now() - interval '5 minutes' then
    return jsonb_build_object('state', 'busy');
  end if;
  if not exists (select 1 from p2_private.api_key_meta where name = 'anthropic_api_key') then
    update public.p2_feedback set urgent = true, claude_status = 'no_key', claude_updated_at = now() where id = r.id;
    return jsonb_build_object('state', 'no_key');
  end if;
  if not p_force then
    select coalesce(nullif(display, '')::integer, 5) into lim from p2_private.api_key_meta where name = 'urgent_daily_limit';
    select count(*) into used from public.p2_feedback
     where user_id = r.user_id and id <> r.id and claude_started_at > now() - interval '1 day';
    if used >= coalesce(lim, 5) then
      update public.p2_feedback set claude_status = 'limited', claude_updated_at = now() where id = r.id;
      return jsonb_build_object('state', 'limited');
    end if;
  end if;
  update public.p2_feedback
     set urgent = true, claude_status = 'running', claude_started_at = now(), claude_updated_at = now(),
         claude_error = null, claude_attempts = claude_attempts + 1
   where id = r.id;
  return jsonb_build_object('state', 'started');
end $fn$;

-- 수정안은 나왔는데 PR을 아직 못 만든 의견(answered)을 이어서 처리할 차례를 잡는다.
create or replace function public.p2_feedback_claim_pr(p_id uuid) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, p2_private
as $fn$
declare r public.p2_feedback;
begin
  if not coalesce(p2_private.is_active(), false) then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  select * into r from public.p2_feedback where id = p_id for update;
  if not found or not (r.user_id = auth.uid() or coalesce(p2_private.is_manager(), false)) then return jsonb_build_object('state', 'skipped'); end if;
  if not (r.claude_status = 'answered' or (r.claude_status = 'pr_running' and r.claude_updated_at < now() - interval '5 minutes')) then
    return jsonb_build_object('state', 'skipped');
  end if;
  update public.p2_feedback set claude_status = 'pr_running', claude_updated_at = now() where id = r.id;
  return jsonb_build_object('state', 'started');
end $fn$;

-- 관리자: '반영됨' 표시(처리 완료도 함께)
create or replace function public.p2_feedback_mark_applied(p_id uuid) returns void
language plpgsql security definer set search_path = pg_catalog, public, p2_private
as $fn$
begin
  if not coalesce(p2_private.is_manager(), false) then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  update public.p2_feedback set claude_status = 'applied', claude_updated_at = now(), status = 'done' where id = p_id;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0002'; end if;
end $fn$;

-- Edge Function(service_role) 전용 -------------------------------------------------
create or replace function public.p2_feedback_job(p_id uuid) returns jsonb
language sql stable security definer set search_path = pg_catalog, public
as $fn$
  select jsonb_build_object('id', id, 'kind', kind, 'message', message, 'page', page, 'screenshot_path', screenshot_path,
    'claude_status', claude_status, 'claude_answer', claude_answer, 'created_at', created_at)
    from public.p2_feedback where id = p_id
$fn$;

create or replace function public.p2_job_api_keys() returns jsonb
language sql stable security definer set search_path = pg_catalog, p2_private
as $fn$
  select coalesce(jsonb_object_agg(m.name, d.decrypted_secret), '{}'::jsonb)
    from p2_private.api_key_meta m join vault.decrypted_secrets d on d.id = m.vault_id
   where m.name = any (p2_private.api_key_names())
$fn$;

create or replace function public.p2_job_api_key_report(p_name text, p_ok boolean, p_error text, p_check boolean, p_actor_name text) returns void
language plpgsql security definer set search_path = pg_catalog, p2_private
as $fn$
begin
  if p_name is null or not (p_name = any (p2_private.api_key_names())) then return; end if;
  update p2_private.api_key_meta
     set last_used_at = case when p_ok and not coalesce(p_check, false) then now() else last_used_at end,
         last_error = case when p_ok then null else nullif(p2_private.api_key_scrub(p_error), '') end,
         last_error_at = case when p_ok then last_error_at else now() end,
         last_check_at = case when coalesce(p_check, false) then now() else last_check_at end,
         last_check_ok = case when coalesce(p_check, false) then p_ok else last_check_ok end
   where name = p_name;
  if found and coalesce(p_check, false) then
    insert into p2_private.api_key_events (name, action, actor_name) values (p_name, case when p_ok then 'check_ok' else 'check_fail' end, left(p_actor_name, 80));
  end if;
end $fn$;

create or replace function public.p2_feedback_job_update(p_id uuid, p_status text, p_summary text, p_patch text, p_pr_url text, p_error text, p_answer jsonb, p_model text) returns void
language plpgsql security definer set search_path = pg_catalog, public
as $fn$
begin
  if p_status not in ('answered','proposed','pr_open','failed','no_key') then raise exception 'INVALID_STATUS' using errcode = '22023'; end if;
  update public.p2_feedback
     set claude_status = p_status,
         claude_summary = coalesce(left(p_summary, 4000), claude_summary),
         claude_patch = coalesce(left(p_patch, 60000), claude_patch),
         claude_answer = case when p_status = 'answered' then p_answer when p_status in ('pr_open','proposed') then null else claude_answer end,
         pr_url = case when p_pr_url ~ '^https://github\.com/[A-Za-z0-9._-]+/[A-Za-z0-9._-]+/pull/[0-9]+$' then p_pr_url else pr_url end,
         claude_error = left(p_error, 1000),
         claude_model = coalesce(left(p_model, 80), claude_model),
         claude_updated_at = now()
   where id = p_id;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0002'; end if;
end $fn$;

revoke all on function p2_private.api_key_problem(text, text), p2_private.api_key_scrub(text), p2_private.assert_owner() from public, anon, authenticated;
revoke all on function public.p2_api_key_status(), public.p2_api_key_set(text, text), public.p2_api_key_clear(text),
  public.p2_feedback_claim(uuid, boolean), public.p2_feedback_claim_pr(uuid), public.p2_feedback_mark_applied(uuid),
  public.p2_feedback_job(uuid), public.p2_job_api_keys(), public.p2_job_api_key_report(text, boolean, text, boolean, text),
  public.p2_feedback_job_update(uuid, text, text, text, text, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.p2_api_key_status(), public.p2_api_key_set(text, text), public.p2_api_key_clear(text),
  public.p2_feedback_claim(uuid, boolean), public.p2_feedback_claim_pr(uuid), public.p2_feedback_mark_applied(uuid) to authenticated;
grant execute on function public.p2_feedback_job(uuid), public.p2_job_api_keys(), public.p2_job_api_key_report(text, boolean, text, boolean, text),
  public.p2_feedback_job_update(uuid, text, text, text, text, text, jsonb, text) to service_role;
