import Portal from '../components/Portal';

export default async function Page({ searchParams }) {
  const { auth } = await searchParams;
  const error = auth === 'failed' ? 'Google 로그인을 완료하지 못했습니다. 다시 시도해 주세요.'
    : auth === 'logout' ? '로그아웃을 완료하지 못했습니다. 다시 시도해 주세요.' : null;
  return <Portal authError={error} rfpEnabled />;
}
