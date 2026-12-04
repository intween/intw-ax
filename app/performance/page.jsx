import { workPage } from '../work-page';
import PerformanceClient from './PerformanceClient';

export const dynamic = 'force-dynamic';
export const metadata = { title: '수행실적', robots: { index: false, follow: false } };

export default function Page() {
  return workPage({ active: 'performance', title: '수행실적', description: '실적을 검색하고, 내 담당 실적을 직접 추가·수정합니다. 엑셀 일괄 반영은 관리자 화면에서 합니다.' },
    ({ role, manage }) => <PerformanceClient session={{ role, manage }} />);
}
