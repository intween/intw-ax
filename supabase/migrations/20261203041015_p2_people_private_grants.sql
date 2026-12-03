-- TRUNCATE는 RLS를 우회하므로 비공개 인적사항 표에서는 행 단위 권한만 남긴다.
revoke truncate, references, trigger on public.p2_people_private from authenticated;
