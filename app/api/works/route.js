import { activeRoles, denied, portalSession, reply, sameOrigin } from '../../../lib/session';
import { commitWork, listWorks, removeWork, startWork, workUrl, WorkError } from '../../../modules/works/store.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** 작업함 목록. ?kind=rfp,plan&scope=me|all (팀 전체 공유) */
export async function GET(request) {
  const { db, role, id } = await portalSession({ readOnly: true });
  if (!activeRoles.includes(role)) return denied(role);
  const params = new URL(request.url).searchParams;
  const scope = params.get('scope') === 'me' ? 'me' : 'all';
  try {
    return reply({ items: await listWorks(db, { userId: id, kind: params.get('kind'), scope }), canDeleteAll: role === 'owner', scope });
  } catch (error) {
    return reply({ error: error instanceof WorkError ? error.message : '작업함을 읽지 못했습니다.' }, error.status || 503);
  }
}

/** { op: 'url'|'upload'|'commit'|'remove' }. 읽기는 팀 전체, 저장은 본인 폴더, 지우기는 만든 사람·Owner. */
export async function POST(request) {
  if (!sameOrigin(request)) return reply({ error: '요청 출처를 확인해 주세요.' }, 403);
  const { db, role, id: userId } = await portalSession();
  if (!activeRoles.includes(role)) return denied(role);
  const body = await request.json().catch(() => null);
  if (!body || typeof body.op !== 'string') return reply({ error: '요청을 확인해 주세요.' }, 400);
  try {
    if (body.op === 'url') return reply(await workUrl(db, String(body.id || '')));
    if (body.op === 'upload') return reply(await startWork(db, { userId, kind: body.kind, name: body.name, size: Number(body.size) }));
    if (body.op === 'commit') return reply(await commitWork(db, { userId, id: body.id, kind: body.kind, name: body.name, size: body.size, note: body.note }));
    if (body.op === 'remove') return reply(await removeWork(db, String(body.id || ''), { userId, owner: role === 'owner' }));
    return reply({ error: '지원하지 않는 요청입니다.' }, 400);
  } catch (error) {
    if (error instanceof WorkError) return reply({ error: error.message }, error.status);
    return reply({ error: '처리하지 못했습니다. 잠시 후 다시 시도하세요.' }, 500);
  }
}
