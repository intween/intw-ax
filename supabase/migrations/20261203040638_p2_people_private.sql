-- 증명서용 민감 인적사항(생년월일·성별·주소). Owner·전체관리자만 읽고 쓴다.
-- 주민등록번호 뒷자리는 저장하지 않는다(발급 때 YYMMDD-N****** 로만 만든다). 실제 값은 운영 DB에만 있고 저장소에는 없다.
create table public.p2_people_private (
  employee_id text primary key references public.p2_people(employee_id) on delete cascade,
  birth_date date check (birth_date between date '1900-01-01' and date '2100-01-01'),
  gender text check (gender in ('남', '여')),
  address text check (char_length(address) <= 200),
  updated_at timestamptz not null default now()
);
alter table public.p2_people_private enable row level security;
revoke all on public.p2_people_private from anon;
create policy p2_people_private_select on public.p2_people_private for select to authenticated using ((select p2_private.is_manager()));
create policy p2_people_private_insert on public.p2_people_private for insert to authenticated with check ((select p2_private.is_manager()));
create policy p2_people_private_update on public.p2_people_private for update to authenticated
  using ((select p2_private.is_manager())) with check ((select p2_private.is_manager()));
create policy p2_people_private_delete on public.p2_people_private for delete to authenticated using ((select p2_private.is_manager()));

-- 금액 문자열 → 원. '총액 중 인트윈 몫'은 '중' 뒤 금액, '금액 (비율%)'은 괄호 앞 금액, 숫자가 없으면 null.
create function public.p2_amount_won(raw text) returns numeric
language sql immutable set search_path = '' as $$
  select case when coalesce(raw, '') ~ '[억만천]' then null when d ~ '^[0-9]{1,15}$' then d::numeric end
  from (select regexp_replace(
      regexp_replace(
        case when position('중' in coalesce(raw, '')) > 0
             then substr(raw, length(raw) - position('중' in reverse(raw)) + 2) else coalesce(raw, '') end,
        '\([^)]*\)', '', 'g'),
      '[^0-9]', '', 'g') as d) s;
$$;

-- 홈 요약과 차트가 같은 금액 규칙을 쓴다.
create or replace function public.p2_dashboard() returns jsonb
language sql stable set search_path to '' as $function$
  select jsonb_build_object(
    'people', (select jsonb_build_object(
      'active', count(*) filter (where employment_status = '재직'),
      'fulltime', count(*) filter (where employment_status = '재직' and work_type = '상근'),
      'parttime', count(*) filter (where employment_status = '재직' and work_type = '비상근'))
      from public.p2_people),
    'performance', (select jsonb_build_object(
      'total', count(*),
      'amount', coalesce(sum(public.p2_amount_won(amount)), 0),
      'clients', count(distinct coalesce(nullif(btrim(client), ''), nullif(btrim(issuer), ''))))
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
$function$;

create or replace function public.p2_charts(p_from text default null, p_to text default null) returns jsonb
language sql stable security invoker set search_path = '' as $$
  with perf as (
    select year, nullif(btrim(category), '') as category,
      coalesce(nullif(btrim(client), ''), nullif(btrim(issuer), '')) as client,
      case
        when nullif(btrim(evidence_status), '') is null then '미기재'
        when evidence_status like '나라장터%' then '나라장터'
        when evidence_status like '수기실적%' then '수기실적'
        when evidence_status like '%발급불가%' or evidence_status like '%미발행%' then '발급불가·미발행'
        else '기타'
      end as evidence,
      public.p2_amount_won(amount) as amt
    from public.p2_performance
    where (p_from is null or p_from !~ '^[0-9]{4}$' or year >= p_from)
      and (p_to is null or p_to !~ '^[0-9]{4}$' or year <= p_to)
  )
  select jsonb_build_object(
    'year_bounds', (select jsonb_build_object('min', min(year), 'max', max(year)) from public.p2_performance),
    'by_year', coalesce((select jsonb_agg(jsonb_build_object('year', year, 'count', n, 'amount', a) order by year)
      from (select year, count(*) n, coalesce(sum(amt), 0) a from perf where year is not null group by year) y), '[]'::jsonb),
    'by_category', coalesce((select jsonb_agg(jsonb_build_object('label', category, 'count', n, 'amount', a) order by n desc, category)
      from (select category, count(*) n, coalesce(sum(amt), 0) a from perf where category is not null group by category order by n desc, category limit 12) c), '[]'::jsonb),
    'by_evidence', coalesce((select jsonb_agg(jsonb_build_object('label', evidence, 'count', n, 'amount', a) order by n desc, evidence)
      from (select evidence, count(*) n, coalesce(sum(amt), 0) a from perf group by evidence) e), '[]'::jsonb),
    'top_clients', coalesce((select jsonb_agg(jsonb_build_object('label', client, 'count', n, 'amount', a) order by n desc, client)
      from (select client, count(*) n, coalesce(sum(amt), 0) a from perf where client is not null group by client order by n desc, client limit 8) c), '[]'::jsonb),
    'people_by_department', coalesce((select jsonb_agg(jsonb_build_object('label', d, 'count', n) order by n desc, d)
      from (select coalesce(nullif(btrim(department), ''), '미지정') d, count(*) n from public.p2_people
        where employment_status = '재직' group by 1) x), '[]'::jsonb),
    'people_by_position', coalesce((select jsonb_agg(jsonb_build_object('label', d, 'count', n) order by n desc, d)
      from (select coalesce(nullif(btrim(position), ''), '미지정') d, count(*) n from public.p2_people
        where employment_status = '재직' group by 1) x), '[]'::jsonb),
    'people_by_work_type', coalesce((select jsonb_agg(jsonb_build_object('label', work_type, 'count', n) order by work_type)
      from (select work_type, count(*) n from public.p2_people where employment_status = '재직' group by 1) x), '[]'::jsonb)
  );
$$;
revoke execute on function public.p2_charts(text, text) from public, anon, authenticated;
grant execute on function public.p2_charts(text, text) to authenticated;
