import AdminPerformance from './AdminPerformance';
import { portalSession, allRoles } from '../../../lib/session';

export const metadata = { title: '실적 데이터' };

export default async function Page() {
  const { role } = await portalSession({ readOnly: true });
  return <AdminPerformance session={{ role, manage: allRoles.includes(role) }} />;
}
