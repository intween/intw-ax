-- 제안서 서식(최종학력·전공·학위)을 채우기 위한 학력. 명부를 보는 사람이 함께 본다(주민번호·주소 같은 민감값은 p2_people_private).
alter table public.p2_people
  add column education_school text check (char_length(education_school) <= 100),
  add column education_major text check (char_length(education_major) <= 100),
  add column education_degree text check (char_length(education_degree) <= 40),
  add column education_graduated text check (char_length(education_graduated) <= 20);
