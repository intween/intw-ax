import { notFound } from 'next/navigation';
import WorkspaceShell from '../../../components/WorkspaceShell';
import Portal from '../../../components/Portal';
import AdminNav from '../../admin/AdminNav';
import OutputHub from '../../output/OutputHub';
import PeopleDirectory from '../../people/PeopleDirectory';
import OrgChart from '../../people/org/OrgChart';
import ProfileClient from '../../people/[id]/ProfileClient';
import { BarChart, DonutChart, HBarChart, ChartCard } from '../../../components/charts';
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
    case 'profile': return shell('people', <ProfileClient id="SYN-003" preview={previewProfile(true, false)} />);
    case 'profile-self': return shell('people', <ProfileClient id="SYN-003" preview={previewProfile(true, true)} />);
    case 'profile-basic': return shell('people', <ProfileClient id="SYN-003" preview={previewProfile(false, false)} />);
    case 'org': return shell('organization', <OrgChart manage preview={previewPeople} />, { title: '조직도' });
    case 'org-readonly': return shell('organization', <OrgChart manage={false} preview={previewPeople} />, { title: '조직도' });
    case 'output': return shell('output', <OutputHub manage />, { title: '문서 출력', description: '필요한 문서를 골라 누르세요.' });
    case 'admin': return shell('admin', <div className="il-admin"><AdminNav owner /><div className="il-admin-body"><h1>관리자</h1></div></div>);
    case 'charts': return shell('home', <div className="cc-grid-wrap">
      <ChartCard title="연도별 수행실적" takeaway="합성 데이터"><BarChart label="연도별" rows={[2021, 2022, 2023, 2024, 2025, 2026].map((y, i) => ({ label: String(y), value: [1200, 3400, 2800, 5100, 4600, 7300][i] }))} /></ChartCard>
      <ChartCard title="발주처 순위"><HBarChart label="발주처" rows={['가 기관', '나 공단', '다 재단', '라 청', '마 원'].map((l, i) => ({ label: l, value: 12 - i * 2, detail: '합성' }))} /></ChartCard>
      <ChartCard title="근무형태별 인원"><DonutChart unit="명" label="근무형태" rows={[['상근', 24], ['비상근', 9], ['파견', 4], ['기타', 2], ['휴직', 1]].map(([label, value]) => ({ label, value }))} /></ChartCard>
      <section className="cc-card"><h3>입력칸 점검</h3><ul style={{ listStyle: 'none', padding: 0 }}><li><input type="search" placeholder="목록에서 이름 검색" /></li><li><select><option>전체 부서</option></select></li><li><label>메모<input defaultValue="내용" /></label></li></ul></section>
    </div>);
    default: notFound();
  }
}
