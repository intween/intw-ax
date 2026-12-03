import { workPage } from '../work-page';
import ExpensesClient from './ExpensesClient';
export const dynamic = 'force-dynamic';
export const metadata = { title: '법인카드 · INTWEEN Atlas', robots: { index: false, follow: false } };
export default function Page() {
  return workPage({ active: 'expenses', title: '법인카드', description: '결제 직후 영수증을 찍고 용도를 한 줄 남기세요. 월말에 되짚는 시간이 줄어듭니다.' },
    () => <ExpensesClient />);
}
