-- 실적·인력 차트 카드용 집계. security invoker 이므로 기존 RLS 가 그대로 적용된다.
-- 금액은 텍스트 컬럼이므로 쉼표·공백을 제거한 뒤 숫자 형식(^[0-9]+$)인 값만 합산한다.
begin;

create function public.p2_charts(p_from text default null, p_to text default null) returns jsonb
language sql stable security invoker set search_path = '' as $$
  with perf as (
    select year, coalesce(nullif(btrim(category), ''), '기타') as category, nullif(btrim(client), '') as client,
      case when replace(replace(btrim(amount), ',', ''), ' ', '') ~ '^[0-9]+$'
           then replace(replace(btrim(amount), ',', ''), ' ', '')::numeric end as amt
    from public.p2_performance
    where (p_from is null or p_from !~ '^[0-9]{4}$' or year >= p_from)
      and (p_to is null or p_to !~ '^[0-9]{4}$' or year <= p_to)
  )
  select jsonb_build_object(
    'year_bounds', (select jsonb_build_object('min', min(year), 'max', max(year)) from public.p2_performance),
    'by_year', coalesce((select jsonb_agg(jsonb_build_object('year', year, 'count', n, 'amount', a) order by year)
      from (select year, count(*) n, coalesce(sum(amt), 0) a from perf where year is not null group by year) y), '[]'::jsonb),
    'by_category', coalesce((select jsonb_agg(jsonb_build_object('label', category, 'count', n, 'amount', a) order by n desc, category)
      from (select category, count(*) n, coalesce(sum(amt), 0) a from perf group by category order by n desc, category limit 12) c), '[]'::jsonb),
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

commit;
