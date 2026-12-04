import { redirect } from 'next/navigation';
import AccessPanel from '../../../components/admin/AccessPanel';
import { portalSession } from '../../../lib/session';

export const metadata = { title: '계정·권한' };

export default async function Page() {
  const { role, email } = await portalSession({ readOnly: true });
  if (role !== 'owner') redirect('/admin');
  return <AccessPanel session={{ role, email }} />;
}
