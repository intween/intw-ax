-- 새 고유키(사번) person_key 'INTW-0001': 입사일 순(같으면 관리번호 순)으로 한 번 매기고, 이후 새 사람은 다음 번호를 받는다. 바뀌지 않는다.
begin;
with o as (select employee_id, row_number() over (order by hired_on nulls last, employee_id) n from public.p2_people)
update public.p2_people p set person_key = 'INTW-' || lpad(o.n::text, 4, '0') from o where o.employee_id = p.employee_id;

create sequence p2_private.person_key_seq;
select setval('p2_private.person_key_seq', (select count(*) from public.p2_people));
create function p2_private.next_person_key() returns text
language sql volatile security definer set search_path = '' as $$
  select 'INTW-' || lpad(nextval('p2_private.person_key_seq')::text, 4, '0');
$$;
revoke execute on function p2_private.next_person_key() from public, anon;
grant execute on function p2_private.next_person_key() to authenticated;
alter table public.p2_people alter column person_key set default p2_private.next_person_key();
alter table public.p2_people alter column person_key set not null;

-- 사번은 바꿀 수 없다.
create function p2_private.keep_person_key() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.person_key is distinct from old.person_key then raise exception '사번(person_key)은 바꿀 수 없습니다.'; end if;
  return new;
end; $$;
create trigger p2_people_keep_person_key before update of person_key on public.p2_people for each row execute function p2_private.keep_person_key();
commit;
