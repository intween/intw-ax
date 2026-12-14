-- 제안요청서 서식 자동 작성(FILL)의 기준 데이터: 회사정보·재무현황·투입인력·인력이력·회사연혁.
-- 통합명부는 p2_people, 실적증빙리스트는 p2_performance를 그대로 쓴다.
-- 투입인력에 생년월일이 있어 관리자(owner·editor_all)만 읽고 쓴다. 그 밖의 사용자는 명부·실적에서 만든 기본값으로 작업한다.
create table public.p2_rfp_basedata (
  kind text primary key check (kind in ('회사정보', '재무현황', '투입인력', '인력이력', '회사연혁')),
  rows jsonb not null default '[]'::jsonb check (jsonb_typeof(rows) = 'array'),
  source text,
  updated_at timestamptz not null default now(),
  updated_by text
);
alter table public.p2_rfp_basedata enable row level security;
create policy p2_rfp_basedata_read on public.p2_rfp_basedata for select to authenticated using ((select p2_private.is_manager()));
create policy p2_rfp_basedata_insert on public.p2_rfp_basedata for insert to authenticated with check ((select p2_private.is_manager()));
create policy p2_rfp_basedata_update on public.p2_rfp_basedata for update to authenticated using ((select p2_private.is_manager())) with check ((select p2_private.is_manager()));
revoke all on public.p2_rfp_basedata from anon;
grant select, insert, update on public.p2_rfp_basedata to authenticated;
