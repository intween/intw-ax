import { denied, portalSession, reply, sameOrigin } from '../../../../../lib/session';
import { logActivity } from '../../../../../lib/activity.mjs';

// 주민번호 보기: Owner 전용. 암호화된 값을 풀어 주는 DB 함수 p2_reveal_rrn(person)이 있어야 한다(감독자가 추가).
// 함수가 아직 없으면 '준비 중'으로 응답한다. 값은 저장·로그에 남기지 않는다.
export async function POST(request, { params }) {
  if (!sameOrigin(request)) return reply({ error: '요청 출처를 확인해 주세요.' }, 403);
  const { id } = await params;
  const { db, role } = await portalSession();
  if (role !== 'owner') return denied(role);
  const { data, error } = await db.rpc('p2_reveal_rrn', { person: id });
  if (error) {
    if (error.code === 'PGRST202' || error.code === '42883') return reply({ pending: true });
    return reply({ error: '주민번호를 불러오지 못했습니다.' }, error.code === '42501' ? 403 : 503);
  }
  await logActivity(db, { action: 'people.rrn_view', label: '주민번호 조회', detail: { person: id } });
  return reply({ value: typeof data === 'string' ? data : null });
}
