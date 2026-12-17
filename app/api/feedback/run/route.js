import { allRoles, denied, portalSession, reply, sameOrigin } from '../../../../lib/session';
import { callFeedbackJob } from '../../../../lib/feedback-server.mjs';

// 관리자: 의견을 Claude에 (다시) 맡긴다. 긴급이 아니던 의견도 맡길 수 있다(하루 한도 없음).
export async function POST(request) {
  if (!sameOrigin(request)) return reply({ error: '요청 출처를 확인해 주세요.' }, 403);
  const { db, role } = await portalSession();
  if (!allRoles.includes(role)) return denied(role);
  const body = await request.json().catch(() => null);
  if (typeof body?.id !== 'string') return reply({ error: '의견을 확인해 주세요.' }, 400);
  const job = await callFeedbackJob(db, { action: 'run', id: body.id, force: true });
  if (job?.error) return reply({ error: job.error === 'UNREACHABLE' ? '자동 개선 서버에 연결하지 못했어요.' : '맡기지 못했어요. 잠시 후 다시 시도해 주세요.' }, 503);
  return reply({ state: job?.state ?? 'skipped' });
}
