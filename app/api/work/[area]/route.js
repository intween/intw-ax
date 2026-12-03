import { activeRoles, allRoles, denied, portalSession, reply, sameOrigin } from '../../../../lib/session';
import { handleWork, WorkError } from '../../../../lib/work/handlers.mjs';

async function run(request, { params }, method) {
  if (method === 'POST' && !sameOrigin(request)) return reply({ error: '요청 출처를 확인해 주세요.' }, 403);
  const { db, role, id, email } = await portalSession();
  if (!activeRoles.includes(role)) return denied(role);
  const { area } = await params;
  try {
    const body = method === 'POST' ? await request.json().catch(() => null) : null;
    if (method === 'POST' && (!body || typeof body !== 'object')) throw new WorkError('요청을 확인해 주세요.');
    const query = Object.fromEntries(new URL(request.url).searchParams);
    return reply(await handleWork({ area, method, query, body, ctx: { db, role, id, email, manage: allRoles.includes(role) } }));
  } catch (error) {
    if (error instanceof WorkError) return reply({ error: error.message }, error.status);
    return reply({ error: '처리하지 못했습니다. 잠시 후 다시 시도해 주세요.' }, 500);
  }
}
export const GET = (request, context) => run(request, context, 'GET');
export const POST = (request, context) => run(request, context, 'POST');
