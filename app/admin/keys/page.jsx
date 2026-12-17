import { redirect } from 'next/navigation';
import ApiKeys from '../../../components/admin/ApiKeys';
import { portalSession } from '../../../lib/session';

export const metadata = { title: '연동 키' };

export default async function Page() {
  const { role } = await portalSession({ readOnly: true });
  if (role !== 'owner') redirect('/admin');
  return <><div className="portal-intro"><h1>연동 키</h1>
    <p className="muted">긴급 의견 자동 개선에 쓰는 키입니다. DB에 암호화(Vault) 저장되고, 사이트 서버·브라우저에는 내려오지 않습니다. Owner만 볼 수 있어요.</p></div>
    <ApiKeys /></>;
}
