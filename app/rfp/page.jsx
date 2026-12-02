import './rfp.css';
import { redirect } from 'next/navigation';
import RfpClient from './RfpClient';
import { activeRoles, allRoles, portalSession } from '../../lib/session';
import { INVENTORY } from '../../modules/rfp/inventory.js';

export const dynamic = 'force-dynamic';
export const metadata = { title: '제안요청서 도구 | 인트윈 AX', robots: { index: false, follow: false } };

export default async function Page() {
  const { role } = await portalSession({ readOnly: true });
  if (!activeRoles.includes(role)) redirect('/');
  return <RfpClient inventory={INVENTORY} canManage={allRoles.includes(role)} />;
}
