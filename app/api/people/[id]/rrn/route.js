import { resolvePerson } from '../../../../../lib/people-api.mjs';
import { denied, portalSession, reply, sameOrigin } from '../../../../../lib/session';

// 주민번호 보기: Owner 전용. 암호화된 값을 풀어 주는 DB 함수 p2_reveal_rrn(p_employee_id)이 있어야 한다(감독자가 추가).
// 함수가 아직 없으면 '준비 중'으로 응답한다. 조회 기록은 DB 함수가 남긴다(여기서 중복 기록하지 않는다).
export async function POST(request, { params }) {
  if (!sameOrigin(request)) return reply({ error: '요청 출처를 확인해 주세요.' }, 403);
  const { id: key } = await params;
  const { db, role } = await portalSession();
  if (role !== 'owner') return denied(role);
  const found = await resolvePerson(db, key);
  if (!found.person) return reply({ error: '구성원을 찾을 수 없습니다.' }, 404);
  const id = found.person.employee_id;
  const { data, error } = await db.rpc('p2_reveal_rrn', { p_employee_id: id });
  if (error) {
    if (error.code === 'PGRST202' || error.code === '42883') return reply({ pending: true });
    return reply({ error: '주민번호를 불러오지 못했습니다.' }, error.code === '42501' ? 403 : 503);
  }
  return reply({ value: typeof data === 'string' ? data : null });
}
