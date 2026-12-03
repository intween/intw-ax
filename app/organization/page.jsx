import { redirect } from 'next/navigation';
import WorkspaceShell from '../../components/WorkspaceShell';
import { activeRoles, portalSession } from '../../lib/session';
import OrganizationTree from './OrganizationTree';

export const dynamic = 'force-dynamic';

export default async function OrganizationPage() {
  const { db, role } = await portalSession({ readOnly: true });
  if (!activeRoles.includes(role)) redirect('/');
  const people = [];
  let failed = false;
  for (;;) {
    let query = db.from('p2_people').select('employee_id,name,department,position,work_type')
      .eq('employment_status', '재직').order('employee_id').limit(250);
    if (people.length) query = query.gt('employee_id', people.at(-1).employee_id);
    const { data, error } = await query;
    if (error) { failed = true; break; }
    people.push(...data);
    if (data.length < 250) break;
  }
  return <WorkspaceShell active="organization" owner={role === 'owner'} title="조직도"
    description="통합명부의 부서와 재직 상태를 기준으로 표시합니다." back signout>
    {failed ? <p className="portal-error" role="alert">조직도를 불러오지 못했습니다. 잠시 후 다시 열어 주세요.</p>
      : <OrganizationTree people={people} />}
  </WorkspaceShell>;
}
