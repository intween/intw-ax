import { notFound } from 'next/navigation';
import WorkspaceShell from '../../../components/WorkspaceShell';
import Portal from '../../../components/Portal';
import AdminNav from '../../admin/AdminNav';
import OutputHub from '../../output/OutputHub';
import PeopleDirectory from '../../people/PeopleDirectory';
import OrgChart from '../../people/org/OrgChart';
import ProfileClient from '../../people/[id]/ProfileClient';
import { previewPeople, previewProfile } from '../../../lib/preview-data.mjs';

// 개발 서버에서만 열리는 화면 점검 페이지(가짜 데이터). 운영 빌드에서는 404.
export const dynamic = 'force-dynamic';
export const metadata = { title: '화면 점검', robots: { index: false, follow: false } };

export default async function Page({ params }) {
  if (process.env.NODE_ENV === 'production') notFound();
  const { name } = await params;
  const shell = (active, node, extra = {}) => <WorkspaceShell active={active} owner manage signout role="Owner" {...extra}>{node}</WorkspaceShell>;
  switch (name) {
    case 'signin': return <Portal initialSession={{ role: 'signed_out' }} />;
    case 'home': return <Portal initialSession={{ role: 'owner', manage: true }} />;
    case 'people': return shell('people', <PeopleDirectory manage preview={previewPeople} />, { title: '구성원', description: '이름·부서로 찾고, 눌러서 전체 프로필을 확인하세요.' });
    case 'profile': return shell('people', <ProfileClient id="SYN-003" preview={previewProfile('full', false)} />);
    case 'profile-self': return shell('people', <ProfileClient id="SYN-003" preview={previewProfile('full', true)} />);
    case 'profile-basic': return shell('people', <ProfileClient id="SYN-003" preview={{ ...previewProfile('basic'), manage: false, role: 'member' }} />);
    case 'org': return shell('organization', <OrgChart manage preview={previewPeople} />, { title: '조직도' });
    case 'org-readonly': return shell('organization', <OrgChart manage={false} preview={previewPeople} />, { title: '조직도' });
    case 'output': return shell('output', <OutputHub manage />, { title: '문서 출력', description: '필요한 문서를 골라 누르세요.' });
    case 'admin': return shell('admin', <div className="il-admin"><AdminNav owner /><div className="il-admin-body"><h1>관리자</h1></div></div>);
    default: notFound();
  }
}
