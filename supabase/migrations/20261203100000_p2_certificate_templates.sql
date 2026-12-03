-- 증명서 양식 비공개 저장소 + 발급 이력.
-- 실제 회사 양식(HWPX), 항목 연결(mapping.json), 직인 이미지는 이 버킷에만 둔다(저장소/git 금지). Owner만 읽고 쓴다.
begin;

insert into storage.buckets (id, name, public, file_size_limit)
values ('certificate-templates', 'certificate-templates', false, 5242880)
on conflict (id) do update set public = false, file_size_limit = 5242880;

create policy p2_cert_templates_select on storage.objects for select to authenticated
  using (bucket_id = 'certificate-templates' and (select p2_private.access_level()) = 'owner');
create policy p2_cert_templates_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'certificate-templates' and (select p2_private.access_level()) = 'owner');
create policy p2_cert_templates_update on storage.objects for update to authenticated
  using (bucket_id = 'certificate-templates' and (select p2_private.access_level()) = 'owner')
  with check (bucket_id = 'certificate-templates' and (select p2_private.access_level()) = 'owner');
create policy p2_cert_templates_delete on storage.objects for delete to authenticated
  using (bucket_id = 'certificate-templates' and (select p2_private.access_level()) = 'owner');

-- 발급 이력: 누가·어떤 증명서를·몇 명에게 발급했는지만 남긴다. 성명·주민번호·주소 등 개인 값은 저장하지 않는다.
create table public.p2_certificate_log (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  issued_by text not null check (length(issued_by) <= 254),
  kind text not null check (kind in ('employment', 'career')),
  format text not null check (format in ('pdf', 'hwpx', 'both')),
  people_count integer not null check (people_count between 1 and 100),
  purpose text check (length(purpose) <= 100)
);
alter table public.p2_certificate_log enable row level security;
revoke all on public.p2_certificate_log from public, anon, authenticated;
grant select, insert on public.p2_certificate_log to authenticated;
create policy p2_certificate_log_read on public.p2_certificate_log for select to authenticated
  using ((select p2_private.access_level()) = 'owner');
create policy p2_certificate_log_insert on public.p2_certificate_log for insert to authenticated
  with check ((select p2_private.access_level()) in ('owner', 'editor_all') and issued_by = (select p2_private.verified_email()));

commit;
