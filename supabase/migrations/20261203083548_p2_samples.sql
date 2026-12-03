-- 테스트·시연용 예시 문서(제안요청서·세부계획안) 비공개 저장소.
-- 실제 문서는 이 버킷에만 둔다(저장소/git 금지). 활성 사용자는 읽기, Owner만 등록·삭제.
begin;

insert into storage.buckets (id, name, public, file_size_limit)
values ('p2-samples', 'p2-samples', false, 52428800)
on conflict (id) do update set public = false, file_size_limit = 52428800;

create policy p2_samples_select on storage.objects for select to authenticated
  using (bucket_id = 'p2-samples' and (select p2_private.access_level()) in ('owner', 'editor_all', 'editor', 'member'));
create policy p2_samples_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'p2-samples' and (select p2_private.access_level()) = 'owner');
create policy p2_samples_update on storage.objects for update to authenticated
  using (bucket_id = 'p2-samples' and (select p2_private.access_level()) = 'owner')
  with check (bucket_id = 'p2-samples' and (select p2_private.access_level()) = 'owner');
create policy p2_samples_delete on storage.objects for delete to authenticated
  using (bucket_id = 'p2-samples' and (select p2_private.access_level()) = 'owner');

commit;
