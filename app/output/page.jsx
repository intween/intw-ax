import { workPage } from '../work-page';
import OutputHub from './OutputHub';

export const dynamic = 'force-dynamic';
export const metadata = { title: '문서 출력', robots: { index: false, follow: false } };

export default function Page() {
  return workPage({ active: 'output', title: '문서 출력', description: '필요한 문서를 골라 누르세요. 만들어진 파일은 바로 내려받을 수 있습니다.' },
    ({ manage }) => <OutputHub manage={manage} />);
}
