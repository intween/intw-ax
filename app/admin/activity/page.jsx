import '../../activity/activity.css';
import { redirect } from 'next/navigation';
import ActivityClient from '../../activity/ActivityClient';
import { portalSession } from '../../../lib/session';

export const metadata = { title: '활동 기록' };

export default async function Page() {
  const { role } = await portalSession({ readOnly: true });
  if (role !== 'owner') redirect('/admin');
  return <><div className="portal-intro"><h1>활동 기록</h1><p className="muted">내려받기·발급·엑셀 반영·프로필 수정 기록입니다. 사람별로 볼 수 있습니다.</p></div>
    <ActivityClient owner initialScope="all" /></>;
}
