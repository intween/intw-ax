import { redirect } from 'next/navigation';
import { portalSession } from '../../lib/session';
import WorkspaceShell from '../../components/WorkspaceShell';
import MailComposer from './MailComposer';

export const dynamic = 'force-dynamic';

export default async function MailPage() {
  const { role } = await portalSession({ readOnly: true });
  if (role !== 'owner') redirect('/');
  const mailEnabled = Boolean(process.env.RESEND_API_KEY) && process.env.P2_CERTIFICATE_MAIL_ENABLED === 'true';
  return <WorkspaceShell active="mail" owner={role === 'owner'} title="증명서 일괄 메일" description="수신자마다 해당하는 증명서 PDF를 하나씩 첨부합니다." back signout>
    <MailComposer mailEnabled={mailEnabled} />
  </WorkspaceShell>;
}
