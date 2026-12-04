import { redirect } from 'next/navigation';
import { workPage } from '../work-page';
import AccountProfile from '../../components/AccountProfile';
import { portalSession } from '../../lib/session';

export const dynamic = 'force-dynamic';
export const metadata = { title: '내 프로필', robots: { index: false, follow: false } };

// 내 명부 행이 있으면 내 프로필(/people/관리번호)로, 없으면 계정 이름·부서만 고치는 간단한 화면을 보여 준다.
export default async function Page() {
  const { db, role, email } = await portalSession({ readOnly: true });
  if (db && email) {
    const { data } = await db.from('p2_people').select('employee_id,person_key').eq('email', email).maybeSingle();
    if (data?.employee_id) redirect(`/people/${encodeURIComponent(data.person_key ?? data.employee_id)}`);
  }
  return workPage({ active: 'people', title: '내 프로필', description: '명부에 내 이메일로 등록된 정보가 아직 없습니다. 인사팀이 명부에 등록하면 전체 프로필이 열립니다.' },
    () => <AccountProfile />);
}
