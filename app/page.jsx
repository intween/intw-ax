import { redirect } from 'next/navigation';
import Portal from '../components/Portal';
import { allRoles, portalSession } from '../lib/session';

export const dynamic = 'force-dynamic';

// 옛 주소(/?view=...)로 저장된 즐겨찾기를 새 주소로 안내한다.
const legacy = { people: '/people', performance: '/performance', profile: '/me', access: '/admin/access' };

export default async function Page({ searchParams }) {
  const [{ auth, view }, { role, email }] = await Promise.all([searchParams, portalSession({ readOnly: true })]);
  if (typeof view === 'string' && Object.hasOwn(legacy, view)) redirect(legacy[view]);
  const errors = {
    failed: 'Google 로그인을 완료하지 못했습니다. 다시 시도해 주세요.',
    logout: '로그아웃을 완료하지 못했습니다. 다시 시도해 주세요.',
    demo: '데모 아이디 또는 비밀번호를 확인해 주세요.',
  };
  return <Portal authError={Object.hasOwn(errors, auth) ? errors[auth] : null}
    initialSession={{ role, email, manage: allRoles.includes(role) }} />;
}
