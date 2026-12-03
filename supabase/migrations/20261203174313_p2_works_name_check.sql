-- 만든 사람 이름은 본인 이름으로만 남는다(직접 다른 이름을 넣지 못하게).
drop policy p2_works_insert on public.p2_works;
create policy p2_works_insert on public.p2_works for insert to authenticated
  with check ((select p2_private.is_active()) and user_id = (select auth.uid())
    and user_email = (select p2_private.verified_email()) and path like (select auth.uid())::text || '/%'
    and user_name is not distinct from (select p2_private.my_display_name()));
