import './rfp.css';
import { redirect } from 'next/navigation';
import RfpClient from './RfpClient';
import WorkspaceShell from '../../components/WorkspaceShell';
import { activeRoles, allRoles, portalSession } from '../../lib/session';
import { INVENTORY } from '../../modules/rfp/inventory.js';

export const dynamic = 'force-dynamic';
export const metadata = { title: '제안서 도구 · INTWEEN Atlas', robots: { index: false, follow: false } };

export default async function Page({ searchParams }) {
  const [{ tool }, { role }] = await Promise.all([searchParams, portalSession({ readOnly: true })]);
  if (!activeRoles.includes(role)) redirect('/');
  return <WorkspaceShell active="rfp" owner={role === 'owner'} title="제안서 도구" description="제안요청서를 읽고 인력·실적을 바탕으로 제출 서식을 준비합니다." back signout>
    <RfpClient inventory={INVENTORY} initialTool={typeof tool === 'string' ? tool : undefined} canManage={allRoles.includes(role)} />
  </WorkspaceShell>;
}
