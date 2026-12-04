import { allRoles, denied, portalSession, reply, sameOrigin } from '../../../../lib/session';

// 조직도 끌어놓기 저장: 바뀐 사람(관리번호·부서·순서)만 받는다. 기획실/인사팀·Owner 전용(DB 함수도 다시 확인).
export async function POST(request) {
  if (!sameOrigin(request)) return reply({ error: '요청 출처를 확인해 주세요.' }, 403);
  const { db, role } = await portalSession();
  if (!allRoles.includes(role)) return denied(role);
  const body = await request.json().catch(() => null);
  const moves = body?.moves;
  const ok = Array.isArray(moves) && moves.length > 0 && moves.length <= 500 && moves.every((m) =>
    typeof m?.employee_id === 'string' && m.employee_id.length <= 100
    && (m.department == null || (typeof m.department === 'string' && m.department.length <= 120))
    && Number.isInteger(m.sort_order) && m.sort_order >= 0 && m.sort_order <= 100000);
  if (!ok) return reply({ error: '이동 내용을 확인해 주세요.' }, 400);
  const { data, error } = await db.rpc('p2_reorder_people', { moves });
  if (error) {
    const pending = error.code === 'PGRST202' || error.code === '42883' || error.code === '42703';
    return reply({ error: pending ? '조직도 저장 기능이 아직 준비 중입니다. (데이터베이스 업데이트 필요)' : '저장하지 못했습니다.' }, pending ? 501 : 503);
  }
  return reply({ saved: data });
}
