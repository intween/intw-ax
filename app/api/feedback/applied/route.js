import { allRoles, denied, portalSession, reply, sameOrigin } from '../../../../lib/session';

// 관리자: 수정안을 반영(병합·배포)했으면 '반영됨'으로 표시한다. 처리 완료도 함께.
export async function POST(request) {
  if (!sameOrigin(request)) return reply({ error: '요청 출처를 확인해 주세요.' }, 403);
  const { db, role } = await portalSession();
  if (!allRoles.includes(role)) return denied(role);
  const body = await request.json().catch(() => null);
  if (typeof body?.id !== 'string') return reply({ error: '의견을 확인해 주세요.' }, 400);
  const { error } = await db.rpc('p2_feedback_mark_applied', { p_id: body.id });
  if (error) return reply({ error: '표시하지 못했습니다.' }, 503);
  return reply({ ok: true });
}
