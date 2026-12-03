import { workPage } from '../work-page';
import DocumentsClient from './DocumentsClient';
export const dynamic = 'force-dynamic';
export const metadata = { title: '입찰서류 · INTWEEN Atlas', robots: { index: false, follow: false } };
export default function Page() {
  return workPage({ active: 'documents', title: '입찰서류', description: '행정서류의 유효기간을 오늘 기준으로 계산합니다. 만료 전에 재발급하세요.' },
    ({ manage }) => <DocumentsClient manage={manage} />);
}
