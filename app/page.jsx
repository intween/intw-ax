import Portal from '../components/Portal';
import { allRoles, portalSession } from '../lib/session';

export const dynamic = 'force-dynamic';

export default async function Page({ searchParams }) {
  const [{ auth, view }, { role, email }] = await Promise.all([searchParams, portalSession({ readOnly: true })]);
  const errors = {
    failed: 'Google 로그인을 완료하지 못했습니다. 다시 시도해 주세요.',
    logout: '로그아웃을 완료하지 못했습니다. 다시 시도해 주세요.',
    demo: '데모 아이디 또는 비밀번호를 확인해 주세요.',
  };
  return <Portal authError={Object.hasOwn(errors, auth) ? errors[auth] : null}
    initialView={typeof view === 'string' ? view : undefined}
    initialSession={{ role, email, manage: allRoles.includes(role) }} />;
}
