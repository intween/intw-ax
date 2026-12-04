import { redirect } from 'next/navigation';
import WorkspaceShell from '../components/WorkspaceShell';
import { activeRoles, allRoles, portalSession } from '../lib/session';

/** 업무 화면 공통 틀: 로그인·권한 확인 후 상단 메뉴·뒤로가기·제목을 붙인다. */
export async function workPage({ active, title, description }, render) {
  const { role } = await portalSession({ readOnly: true });
  if (!activeRoles.includes(role)) redirect('/');
  return <WorkspaceShell active={active} owner={role === 'owner'} manage={allRoles.includes(role)} title={title} description={description} back signout>
    {render({ role, manage: allRoles.includes(role) })}
  </WorkspaceShell>;
}
