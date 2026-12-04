import AdminPeople from './AdminPeople';
import { portalSession, allRoles } from '../../../lib/session';

export const metadata = { title: '인력 데이터' };

export default async function Page() {
  const { role } = await portalSession({ readOnly: true });
  return <AdminPeople session={{ role, manage: allRoles.includes(role) }} />;
}
