import { redirect } from 'next/navigation';
import WorkspaceShell from '../../components/WorkspaceShell';
import AdminNav from './AdminNav';
import { allRoles, portalSession } from '../../lib/session';

export const dynamic = 'force-dynamic';
export const metadata = { title: { default: '관리자', template: '%s · 관리자 · INTLAS' }, robots: { index: false, follow: false } };

// 관리자 영역 공통 틀: Owner 와 기획실·인사팀(editor_all)만 들어올 수 있다. 일반 직원은 홈으로 돌려보낸다.
export default async function AdminLayout({ children }) {
  const { role } = await portalSession({ readOnly: true });
  if (!allRoles.includes(role)) redirect('/');
  const owner = role === 'owner';
  return <WorkspaceShell active="admin" owner={owner} manage signout>
    <div className="il-admin">
      <AdminNav owner={owner} />
      <div className="il-admin-body">{children}</div>
    </div>
  </WorkspaceShell>;
}
