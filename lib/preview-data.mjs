// 화면 점검(/qa-preview/…)용 가짜 데이터. 개발 서버에서만 쓰이며 실제 인물·연락처가 아니다.
const names = ['김하늘', '이도윤', '박서연', '최지우', '정민준', '강예린', '조현우', '윤서아', '임지호', '한수빈', '오세훈', '신유나', '배준서', '문가은', '장태오', '홍나래'];
const depts = ['기획실', '인사팀', '개발팀', '디자인팀', '사업운영팀'];
const positions = ['사원', '대리', '매니저', '팀장', '이사'];

export const previewPeople = names.map((name, i) => ({
  employee_id: `SYN-${String(i + 1).padStart(3, '0')}`,
  person_key: `INTW-${String(i + 1).padStart(4, '0')}`,
  name,
  department: i === 15 ? null : depts[i % depts.length],
  position: positions[i % positions.length],
  work_type: i % 5 === 4 ? '비상근' : '상근',
  employment_status: i === 13 ? '퇴사' : '재직',
  email: `syn${i + 1}@example.test`,
  phone: i % 2 ? '010-0000-00' + String(10 + i) : null,
  photo_url: null,
  photo_path: null,
  sort_order: Math.floor(i / depts.length),
  hired_on: `20${15 + (i % 9)}-0${1 + (i % 9)}-15`,
}));

export const previewProfile = (manage = true, self = false) => ({
  role: manage ? 'owner' : 'member', manage, self,
  emails: [{ email: 'main@example.test', is_primary: true }, { email: 'sub@example.test', is_primary: false }], emailsReady: true,
  emailRequests: manage ? [{ id: 1, email: 'other@example.test' }] : [],
  accessCards: [{ access_no: '0007', note: null, registered: true }, { access_no: '0412', note: '방문증', registered: false }],
  rrnMasked: manage ? '900101-2******' : null,
  person: { ...previewPeople[2], education_school: '합성대학교', education_major: '경영학', education_degree: '학사', education_graduated: '2018.02',
    employment_period: '5년 3개월' },
  career: [
    { id: 1, kind: '경력', title: '사업 기획 매니저', organization: '합성컴퍼니', period_text: '2019.03 ~ 2022.12', note: '공공 제안 PM', sort_order: 0 },
    { id: 2, kind: '자격', title: '정보처리기사', organization: '합성인증원', period_text: '2018.11', note: null, sort_order: 0 },
    { id: 3, kind: '교육', title: '프로젝트 관리 과정', organization: '합성아카데미', period_text: '2021.05', note: null, sort_order: 0 },
  ],
  careerReady: true,
  performance: [
    { record_key: 'P-1', title: '합성 정보화 전략 수립 용역', client: '합성시청', year: '2023', category: 'ISP' },
    { record_key: 'P-2', title: '합성 플랫폼 구축', client: '합성공단', year: '2022', category: '구축' },
  ],
  private: manage ? { birth_date: '1990-01-01', gender: '여', address: '합성시 가상구 예시로 1', personal_email: 'syn-private@example.test', hr_note: '합성 메모' } : null,
  rrn: manage,
});
