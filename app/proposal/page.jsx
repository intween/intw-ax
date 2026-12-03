import '../rfp/rfp.css';
import { workPage } from '../work-page';
import ProposalClient from './ProposalClient';
export const dynamic = 'force-dynamic';
export const metadata = { title: '제안서 구성 · INTWEEN Atlas', robots: { index: false, follow: false } };
export default function Page() {
  return workPage({ active: 'proposal', title: '제안서 구성', description: '제안요청서 요건에서 슬라이드 구성을 만들고, 고친 뒤 PPT 초안으로 내려받습니다.' },
    () => <ProposalClient />);
}
