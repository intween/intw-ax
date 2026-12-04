import { workPage } from '../../work-page';
import OrgChart from './OrgChart';

export const dynamic = 'force-dynamic';
export const metadata = { title: '조직도', robots: { index: false, follow: false } };

export default function Page() {
  return workPage({ active: 'organization', title: '조직도', description: '부서별 구성원입니다. 기획실·인사팀·Owner는 사람을 끌어서 부서를 옮기거나 순서를 바꿀 수 있습니다.' },
    ({ manage }) => <OrgChart manage={manage} />);
}
