-- 데이터 점검: 비어 있거나 겹치는 값을 화면에서 보여 준다. 호출자 권한(RLS)으로 읽고, 비공개 인적사항은 관리자에게만 집계한다.
create function public.p2_data_check() returns jsonb
language sql stable security invoker set search_path = '' as $$
  with perf as (
    select record_key, nullif(btrim(title), '') as title, array_remove(array[
      case when nullif(btrim(title), '') is null then '과업명' end,
      case when coalesce(nullif(btrim(client), ''), nullif(btrim(issuer), '')) is null then '발주처' end,
      case when public.p2_amount_won(amount) is null then '금액' end,
      case when year is null then '연도' end], null) as missing
    from public.p2_performance
  ), dup as (
    select array_agg(record_key order by length(record_key), record_key) as keys, min(title) as title
    from public.p2_performance where nullif(btrim(title), '') is not null
    group by regexp_replace(title, '\s', '', 'g'), contract_on, amount having count(*) > 1
  ), staff as (
    select employee_id, name, email from public.p2_people where employment_status = '재직'
  ), priv as (
    select s.employee_id, s.name, array_remove(array[
      case when v.birth_date is null then '생년월일' end,
      case when v.gender is null then '성별' end,
      case when nullif(btrim(v.address), '') is null then '주소' when v.address like '%*%' then '주소(가려진 글자 *)' end], null) as missing
    from staff s left join public.p2_people_private v using (employee_id)
    where (select p2_private.is_manager())
  )
  select jsonb_build_object(
    'performance', coalesce((select jsonb_agg(jsonb_build_object('key', record_key, 'title', coalesce(title, '(과업명 없음)'), 'missing', missing)
      order by length(record_key), record_key) from perf where cardinality(missing) > 0), '[]'::jsonb),
    'duplicates', coalesce((select jsonb_agg(jsonb_build_object('keys', keys, 'title', title)) from dup), '[]'::jsonb),
    'people', coalesce((select jsonb_agg(jsonb_build_object('id', employee_id, 'name', name, 'missing', missing) order by employee_id) from (
        select s.employee_id, s.name, array_remove(array[case when nullif(btrim(s.email), '') is null then '이메일' end], null)
          || coalesce((select p.missing from priv p where p.employee_id = s.employee_id), '{}') as missing
        from staff s) x where cardinality(missing) > 0), '[]'::jsonb),
    'private_checked', (select p2_private.is_manager())
  );
$$;
revoke execute on function public.p2_data_check() from public, anon;
grant execute on function public.p2_data_check() to authenticated;
