import { denied, portalSession, reply, sameOrigin } from '../../../../lib/session';
import { callFeedbackJob } from '../../../../lib/feedback-server.mjs';

export const dynamic = 'force-dynamic';

// 관리자 > 연동 키 (Owner 전용). 값은 DB Vault에 암호화 저장되고, 이 서버도 다시 읽지 못한다.
const owner = async () => {
  const session = await portalSession();
  return session.role === 'owner' ? session : { ...session, blocked: true };
};
const fail = (error, fallback) => reply({ error: error?.code === '22023' || error?.code === '42501' ? error.message : fallback }, error?.code === '42501' ? 403 : 400);

export async function GET() {
  const { db, role, blocked } = await owner();
  if (blocked) return denied(role === 'signed_out' || role === 'unavailable' ? role : 'forbidden');
  const { data, error } = await db.rpc('p2_api_key_status');
  if (error) return fail(error, '연동 키 상태를 불러오지 못했습니다.');
  return reply(data);
}

// POST { name, value } 저장 · { action: 'check' } 연결 확인
export async function POST(request) {
  if (!sameOrigin(request)) return reply({ error: '요청 출처를 확인해 주세요.' }, 403);
  const { db, role, blocked } = await owner();
  if (blocked) return denied(role === 'signed_out' || role === 'unavailable' ? role : 'forbidden');
  const body = await request.json().catch(() => null);
  if (body?.action === 'check') {
    const result = await callFeedbackJob(db, { action: 'check' });
    if (result?.error) return reply({ error: '연결 확인 서버에 닿지 못했어요. 잠시 후 다시 시도해 주세요.' }, 503);
    return reply(result);
  }
  if (typeof body?.name !== 'string' || typeof body?.value !== 'string' || body.value.length > 400) return reply({ error: '값을 확인해 주세요.' }, 400);
  const { data, error } = await db.rpc('p2_api_key_set', { p_name: body.name, p_value: body.value });
  if (error) return fail(error, '저장하지 못했습니다.');
  return reply(data);
}

export async function DELETE(request) {
  if (!sameOrigin(request)) return reply({ error: '요청 출처를 확인해 주세요.' }, 403);
  const { db, role, blocked } = await owner();
  if (blocked) return denied(role === 'signed_out' || role === 'unavailable' ? role : 'forbidden');
  const name = new URL(request.url).searchParams.get('name');
  const { data, error } = await db.rpc('p2_api_key_clear', { p_name: name });
  if (error) return fail(error, '지우지 못했습니다.');
  return reply(data);
}
