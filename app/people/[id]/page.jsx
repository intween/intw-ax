import { workPage } from '../../work-page';
import ProfileClient from './ProfileClient';

export const dynamic = 'force-dynamic';
export const metadata = { title: '프로필', robots: { index: false, follow: false } };

export default async function Page({ params }) {
  const { id } = await params;
  return workPage({ active: 'people' }, () => <ProfileClient id={id} />);
}
