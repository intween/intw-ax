-- 증명서 메일용 개인 이메일(gmail 등). 회사 메일은 p2_people.email. Owner·전체관리자만(RLS는 기존 정책 그대로).
alter table public.p2_people_private
  add column personal_email text check (personal_email is null or (char_length(personal_email) <= 254 and personal_email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'));
