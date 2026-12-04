import { workPage } from '../work-page';
import PeopleDirectory from './PeopleDirectory';

export const dynamic = 'force-dynamic';
export const metadata = { title: '구성원', robots: { index: false, follow: false } };

export default function Page() {
  return workPage({ active: 'people', title: '구성원', description: '이름·부서로 찾고, 눌러서 전체 프로필을 확인하세요.' },
    ({ manage }) => <PeopleDirectory manage={manage} />);
}
