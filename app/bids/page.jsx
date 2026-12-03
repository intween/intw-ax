import '../rfp/rfp.css';
import { workPage } from '../work-page';
import BidsClient from './BidsClient';
export const dynamic = 'force-dynamic';
export const metadata = { title: '입찰공고 · INTWEEN Atlas', robots: { index: false, follow: false } };
export default async function Page({ searchParams }) {
  const { bid, no, ord } = await searchParams;
  const initial = typeof bid === 'string' ? bid : typeof no === 'string' ? `${no}~${typeof ord === 'string' ? ord : '000'}` : '';
  return workPage({ active: 'bids', title: '입찰공고', description: '나라장터 공고를 확인하고, 제안요청서를 올려 참가자격과 필요한 서식을 보고, 실적·인력을 골라 서식을 채웁니다.' },
    ({ manage }) => <BidsClient manage={manage} initialBid={initial} />);
}
