begin;

-- Parity with the retired Apps Script workspace: 입찰공고, 입찰서류, 보상휴가, 연차, 법인카드, 홈 대시보드.
-- Access follows the existing levels from p2_private.access_level():
--   owner / editor_all = manage everything, editor / member = read shared data and only their own personal rows.

create function p2_private.is_manager() returns boolean
language sql stable security definer set search_path = '' as $$
  select p2_private.access_level() in ('owner', 'editor_all');
$$;
create function p2_private.is_active() returns boolean
language sql stable security definer set search_path = '' as $$
  select p2_private.access_level() in ('owner', 'editor_all', 'editor', 'member');
$$;
revoke execute on function p2_private.is_manager(), p2_private.is_active() from public, anon, authenticated;
grant execute on function p2_private.is_manager(), p2_private.is_active() to authenticated;

-- ── 입찰공고 (나라장터 공고, 공개 자료) ──────────────────────────
create table public.p2_bids (
  bid_no text not null check (length(btrim(bid_no)) between 1 and 40),
  bid_ord text not null default '000' check (length(bid_ord) <= 10),
  kind text check (length(kind) <= 20),
  name text not null check (length(btrim(name)) between 1 and 400),
  notice_org text check (length(notice_org) <= 200),
  demand_org text check (length(demand_org) <= 200),
  method text check (length(method) <= 100),
  bid_method text check (length(bid_method) <= 100),
  noticed_at timestamptz,
  closes_at timestamptz,
  opens_at timestamptz,
  budget numeric(20, 0) check (budget >= 0),
  estimate numeric(20, 0) check (estimate >= 0),
  keywords text check (length(keywords) <= 400),
  url text check (length(url) <= 600 and (url is null or url ~ '^https?://')),
  attachments jsonb not null default '[]'::jsonb check (jsonb_typeof(attachments) = 'array' and jsonb_array_length(attachments) <= 20),
  collected_at timestamptz not null default now(),
  primary key (bid_no, bid_ord)
);
create index p2_bids_closes on public.p2_bids (closes_at desc nulls last, bid_no);
create index p2_bids_noticed on public.p2_bids (noticed_at desc nulls last, bid_no);

create table public.p2_bid_settings (
  id boolean primary key default true check (id),
  keywords text not null default '' check (length(keywords) <= 4000),
  exclude_keywords text not null default '' check (length(exclude_keywords) <= 4000),
  last_collected_at timestamptz,
  last_result jsonb
);
insert into public.p2_bid_settings (id) values (true);

-- ── 입찰행정서류 (만료일만 저장, 상태는 항상 오늘 기준으로 계산) ─────────
create table public.p2_bid_documents (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 200),
  org text check (length(org) <= 120),
  issued_on date,
  expires_on date,
  file_url text check (length(file_url) <= 600 and (file_url is null or file_url ~ '^https?://')),
  note text check (length(note) <= 500),
  updated_at timestamptz not null default now()
);
create index p2_bid_documents_expiry on public.p2_bid_documents (expires_on nulls last, name);

-- ── 보상휴가 원장 (다우오피스 사본, 개인정보라 본인 행만) ──────────────
create table public.p2_leave_ledger (
  id uuid primary key default gen_random_uuid(),
  person_email text check (person_email = lower(person_email) and length(person_email) <= 254),
  person_name text not null check (length(btrim(person_name)) between 1 and 120),
  department text check (length(department) <= 120),
  kind text not null check (kind in ('발생', '사용')),
  on_date date not null,
  hours numeric(6, 2) not null check (hours > 0 and hours <= 400),
  reason text check (length(reason) <= 300),
  expires_on date,
  source text check (length(source) <= 60),
  note text check (length(note) <= 300),
  created_at timestamptz not null default now()
);
create index p2_leave_ledger_person on public.p2_leave_ledger (person_name, on_date);
create index p2_leave_ledger_email on public.p2_leave_ledger (person_email);

-- ── 연차 소진 기한 (담당자가 옮겨 적은 값, 관리자 + 본인) ───────────────
create table public.p2_annual_leave (
  person_name text primary key check (length(btrim(person_name)) between 1 and 120),
  person_email text check (person_email = lower(person_email) and length(person_email) <= 254),
  hired_on date,
  period_label text check (length(period_label) <= 120),
  deadline_on date,
  total_days numeric(5, 1) check (total_days >= 0),
  remaining_days numeric(5, 1) check (remaining_days >= 0),
  note text check (length(note) <= 300),
  updated_at timestamptz not null default now()
);
create index p2_annual_leave_email on public.p2_annual_leave (person_email);

-- ── 법인카드 지출 ────────────────────────────────────────────────
create table public.p2_expenses (
  id uuid primary key default gen_random_uuid(),
  spent_on date not null,
  store text check (length(store) <= 200),
  amount numeric(14, 0) not null check (amount > 0),
  card_last4 text check (card_last4 ~ '^[0-9]{4}$'),
  account text check (length(account) <= 60),
  project text check (length(project) <= 200),
  purpose text not null check (length(btrim(purpose)) between 1 and 500),
  note text check (length(note) <= 500),
  receipt_path text check (length(receipt_path) <= 300),
  created_by uuid not null default auth.uid() references auth.users(id),
  created_email text not null default '' check (length(created_email) <= 254),
  created_at timestamptz not null default now()
);
create index p2_expenses_recent on public.p2_expenses (created_at desc, id);
create index p2_expenses_owner on public.p2_expenses (created_by, created_at desc);

alter table public.p2_bids enable row level security;
alter table public.p2_bid_settings enable row level security;
alter table public.p2_bid_documents enable row level security;
alter table public.p2_leave_ledger enable row level security;
alter table public.p2_annual_leave enable row level security;
alter table public.p2_expenses enable row level security;
revoke all on public.p2_bids, public.p2_bid_settings, public.p2_bid_documents, public.p2_leave_ledger,
  public.p2_annual_leave, public.p2_expenses from public, anon, authenticated;
grant select, insert, update, delete on public.p2_bids, public.p2_bid_documents, public.p2_leave_ledger,
  public.p2_annual_leave to authenticated;
grant select, update on public.p2_bid_settings to authenticated;
grant select, insert, update, delete on public.p2_expenses to authenticated;

-- 공고와 입찰서류는 업무 계정 모두 읽고 관리 권한만 바꾼다.
create policy p2_bids_read on public.p2_bids for select to authenticated using ((select p2_private.is_active()));
create policy p2_bids_write on public.p2_bids for insert to authenticated with check ((select p2_private.is_manager()));
create policy p2_bids_update on public.p2_bids for update to authenticated
  using ((select p2_private.is_manager())) with check ((select p2_private.is_manager()));
create policy p2_bids_delete on public.p2_bids for delete to authenticated using ((select p2_private.is_manager()));

create policy p2_bid_settings_read on public.p2_bid_settings for select to authenticated using ((select p2_private.is_active()));
create policy p2_bid_settings_update on public.p2_bid_settings for update to authenticated
  using ((select p2_private.is_manager())) with check ((select p2_private.is_manager()));

create policy p2_bid_documents_read on public.p2_bid_documents for select to authenticated using ((select p2_private.is_active()));
create policy p2_bid_documents_insert on public.p2_bid_documents for insert to authenticated with check ((select p2_private.is_manager()));
create policy p2_bid_documents_update on public.p2_bid_documents for update to authenticated
  using ((select p2_private.is_manager())) with check ((select p2_private.is_manager()));
create policy p2_bid_documents_delete on public.p2_bid_documents for delete to authenticated using ((select p2_private.is_manager()));

-- 휴가·연차: 관리 권한은 전체, 나머지는 본인 이메일의 행만 읽는다.
create policy p2_leave_read on public.p2_leave_ledger for select to authenticated using (
  (select p2_private.is_manager())
  or ((select p2_private.is_active()) and person_email = (select p2_private.verified_email())));
create policy p2_leave_insert on public.p2_leave_ledger for insert to authenticated with check ((select p2_private.is_manager()));
create policy p2_leave_update on public.p2_leave_ledger for update to authenticated
  using ((select p2_private.is_manager())) with check ((select p2_private.is_manager()));
create policy p2_leave_delete on public.p2_leave_ledger for delete to authenticated using ((select p2_private.is_manager()));

create policy p2_annual_read on public.p2_annual_leave for select to authenticated using (
  (select p2_private.is_manager())
  or ((select p2_private.is_active()) and person_email = (select p2_private.verified_email())));
create policy p2_annual_insert on public.p2_annual_leave for insert to authenticated with check ((select p2_private.is_manager()));
create policy p2_annual_update on public.p2_annual_leave for update to authenticated
  using ((select p2_private.is_manager())) with check ((select p2_private.is_manager()));
create policy p2_annual_delete on public.p2_annual_leave for delete to authenticated using ((select p2_private.is_manager()));

-- 지출: 등록자 본인 행 + 관리 권한. 등록자는 로그인 계정으로 고정한다.
create policy p2_expenses_read on public.p2_expenses for select to authenticated using (
  (select p2_private.is_manager())
  or ((select p2_private.is_active()) and created_by = (select auth.uid())));
create policy p2_expenses_insert on public.p2_expenses for insert to authenticated with check (
  (select p2_private.is_active()) and created_by = (select auth.uid())
  and created_email = coalesce((select p2_private.verified_email()), ''));
create policy p2_expenses_update on public.p2_expenses for update to authenticated
  using ((select p2_private.is_manager()) or ((select p2_private.is_active()) and created_by = (select auth.uid())))
  with check (created_by = (select auth.uid()) or (select p2_private.is_manager()));
create policy p2_expenses_delete on public.p2_expenses for delete to authenticated using (
  (select p2_private.is_manager())
  or ((select p2_private.is_active()) and created_by = (select auth.uid())));

-- 홈 대시보드: 한 번의 호출로 집계. SECURITY INVOKER라 RLS가 보여 주는 범위만 센다.
create function public.p2_dashboard() returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'people', (select jsonb_build_object(
      'active', count(*) filter (where employment_status = '재직'),
      'fulltime', count(*) filter (where employment_status = '재직' and work_type = '상근'),
      'parttime', count(*) filter (where employment_status = '재직' and work_type = '비상근'))
      from public.p2_people),
    'performance', (select jsonb_build_object(
      'total', count(*),
      'amount', coalesce(sum(case when replace(btrim(amount), ',', '') ~ '^[0-9]+$' then replace(btrim(amount), ',', '')::numeric end), 0),
      'clients', count(distinct nullif(btrim(client), '')))
      from public.p2_performance),
    'performance_by_year', coalesce((select jsonb_agg(jsonb_build_object('year', year, 'count', n) order by year)
      from (select year, count(*) n from public.p2_performance where year is not null group by year order by year desc limit 8) y), '[]'::jsonb),
    'performance_by_category', coalesce((select jsonb_agg(jsonb_build_object('category', category, 'count', n) order by n desc)
      from (select coalesce(nullif(btrim(category), ''), '기타') category, count(*) n from public.p2_performance group by 1 order by n desc limit 8) c), '[]'::jsonb),
    'bids', (select jsonb_build_object(
      'open', count(*) filter (where closes_at is null or closes_at >= now()),
      'urgent', count(*) filter (where closes_at >= now() and closes_at < now() + interval '3 days'),
      'collected_today', count(*) filter (where collected_at >= now() - interval '1 day'))
      from public.p2_bids),
    'urgent_bids', coalesce((select jsonb_agg(jsonb_build_object('bid_no', bid_no, 'bid_ord', bid_ord, 'name', name, 'closes_at', closes_at) order by closes_at)
      from (select bid_no, bid_ord, name, closes_at from public.p2_bids
        where closes_at >= now() and closes_at < now() + interval '7 days' order by closes_at limit 5) b), '[]'::jsonb),
    'documents', (select jsonb_build_object(
      'expired', count(*) filter (where expires_on < current_date),
      'imminent', count(*) filter (where expires_on >= current_date and expires_on <= current_date + 60),
      'total', count(*))
      from public.p2_bid_documents),
    'expenses_month', (select jsonb_build_object('count', count(*), 'amount', coalesce(sum(amount), 0))
      from public.p2_expenses where spent_on >= date_trunc('month', current_date)::date)
  );
$$;
revoke execute on function public.p2_dashboard() from public, anon, authenticated;
grant execute on function public.p2_dashboard() to authenticated;

-- 영수증 원본(증빙)은 비공개 버킷에 두고 본인 폴더(<user id>/…)만 읽고 쓴다. 관리 권한은 전체를 읽는다.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('p2-receipts', 'p2-receipts', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy p2_receipts_read on storage.objects for select to authenticated using (
  bucket_id = 'p2-receipts' and (
    (select p2_private.is_manager())
    or ((select p2_private.is_active()) and (storage.foldername(name))[1] = (select auth.uid())::text)));
create policy p2_receipts_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'p2-receipts' and (select p2_private.is_active())
  and (storage.foldername(name))[1] = (select auth.uid())::text);

commit;
