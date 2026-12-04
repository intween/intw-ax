import { redirect } from 'next/navigation';
import DisplaySettings from '../../../components/DisplaySettings';
import { portalSession } from '../../../lib/session';

export const metadata = { title: '화면 설정' };

export default async function Page() {
  const { role } = await portalSession({ readOnly: true });
  if (role !== 'owner') redirect('/admin');
  return <><div className="portal-intro"><h1>화면 설정</h1><p className="muted">기록은 계속 남기고, 화면에서만 보이거나 숨깁니다.</p></div><DisplaySettings /></>;
}
