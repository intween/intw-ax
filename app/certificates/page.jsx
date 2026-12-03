import './certificates.css';
import { redirect } from 'next/navigation';
import WorkspaceShell from '../../components/WorkspaceShell';
import { allRoles, portalSession } from '../../lib/session';
import CertificatesClient from './CertificatesClient';
import { readDisplay } from '../../lib/display-settings.mjs';

export const dynamic = 'force-dynamic';
export const metadata = { title: '증명서 발급 · INTWEEN Atlas', robots: { index: false, follow: false } };

export default async function CertificatesPage({ searchParams }) {
  const [{ tab }, { role, db }] = await Promise.all([searchParams, portalSession({ readOnly: true })]);
  if (!allRoles.includes(role)) redirect('/');
  const owner = role === 'owner';
  const showHistory = owner && (await readDisplay(db)).certificateHistory;
  const mailEnabled = Boolean(process.env.RESEND_API_KEY) && process.env.P2_CERTIFICATE_MAIL_ENABLED === 'true';
  return <WorkspaceShell active="certificates" owner={owner} title="증명서 발급"
    description="통합명부에서 사람을 골라 재직·경력증명서를 HWPX/PDF로 만들고, 필요하면 바로 메일로 보냅니다." back signout>
    <CertificatesClient owner={owner} showHistory={showHistory} mailEnabled={mailEnabled} initialTab={typeof tab === 'string' ? tab : undefined} />
  </WorkspaceShell>;
}
