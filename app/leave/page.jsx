import { workPage } from '../work-page';
import LeaveClient from './LeaveClient';
export const dynamic = 'force-dynamic';
export const metadata = { title: '휴가·연차 · INTWEEN Atlas', robots: { index: false, follow: false } };
export default function Page() {
  return workPage({ active: 'leave', title: '휴가·연차', description: '보상휴가 잔여와 소멸 임박, 연차 소진 기한을 확인합니다. 정본은 다우오피스이며 여기는 확인용 사본입니다.' },
    ({ manage }) => <LeaveClient manage={manage} />);
}
