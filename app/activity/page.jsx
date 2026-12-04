import './activity.css';
import { redirect } from 'next/navigation';
import WorkspaceShell from '../../components/WorkspaceShell';
import { activeRoles, allRoles, portalSession } from '../../lib/session';
import ActivityClient from './ActivityClient';
import { readDisplay } from '../../lib/display-settings.mjs';

export const dynamic = 'force-dynamic';
export const metadata = { title: '내 활동 기록', robots: { index: false, follow: false } };

export default async function ActivityPage({ searchParams }) {
  const [{ scope }, { role, db }] = await Promise.all([searchParams, portalSession({ readOnly: true })]);
  if (!activeRoles.includes(role)) redirect('/');
  const owner = role === 'owner';
  const display = await readDisplay(db);
  if (!display.activity) redirect(owner ? '/admin/display' : '/');
  return <WorkspaceShell active="output" owner={owner} manage={allRoles.includes(role)} title="내 활동 기록"
    description={owner ? '내려받기·발급·엑셀 반영 기록입니다. 전체 사용자 탭에서 사람별 활동을 볼 수 있습니다.' : '내가 내려받거나 발급한 파일과 엑셀 반영 기록입니다.'} back signout>
    <ActivityClient owner={owner} initialScope={owner && scope === 'all' ? 'all' : 'me'} />
  </WorkspaceShell>;
}
