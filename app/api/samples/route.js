import { activeRoles, denied, portalSession, reply, sameOrigin } from '../../../lib/session';
import { commitUpload, listSamples, removeSample, sampleUrl, SampleError, SAMPLE_KINDS, startUpload } from '../../../modules/samples/store.js';
import { logActivity } from '../../../lib/activity.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** 예시 문서 목록. ?kind=rfp|plan */
export async function GET(request) {
  const { db, role } = await portalSession({ readOnly: true });
  if (!activeRoles.includes(role)) return denied(role);
  const kind = new URL(request.url).searchParams.get('kind');
  try {
    return reply({ items: await listSamples(db, Object.hasOwn(SAMPLE_KINDS, kind) ? kind : null), canManage: role === 'owner' });
  } catch (error) {
    return reply({ error: error instanceof SampleError ? error.message : '예시 문서 목록을 읽지 못했습니다.' }, error.status || 503);
  }
}

/** { op: 'url', id } 은 활성 사용자, 'upload'·'commit'·'remove' 는 Owner만. */
export async function POST(request) {
  if (!sameOrigin(request)) return reply({ error: '요청 출처를 확인해 주세요.' }, 403);
  const { db, role } = await portalSession();
  if (!activeRoles.includes(role)) return denied(role);
  const body = await request.json().catch(() => null);
  if (!body || typeof body.op !== 'string') return reply({ error: '요청을 확인해 주세요.' }, 400);
  if (body.op !== 'url' && role !== 'owner') return reply({ error: '예시 문서 등록·삭제는 Owner만 할 수 있습니다.' }, 403);
  try {
    if (body.op === 'url') return reply(await sampleUrl(db, String(body.id || '')));
    if (body.op === 'upload') return reply(await startUpload(db, { kind: body.kind, name: body.name, size: Number(body.size) }));
    if (body.op === 'commit') {
      const item = await commitUpload(db, { id: body.id, kind: body.kind, name: body.name, size: body.size });
      await logActivity(db, { action: 'sample.add', label: `${SAMPLE_KINDS[item.kind]} 예시 등록`, format: item.name.split('.').at(-1).toLowerCase(), detail: { kind: item.kind } });
      return reply(item);
    }
    if (body.op === 'remove') return reply(await removeSample(db, String(body.id || '')));
    return reply({ error: '지원하지 않는 요청입니다.' }, 400);
  } catch (error) {
    if (error instanceof SampleError) return reply({ error: error.message }, error.status);
    return reply({ error: '처리하지 못했습니다. 잠시 후 다시 시도하세요.' }, 500);
  }
}
