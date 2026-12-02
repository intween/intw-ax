import { denied, portalSession, reply, sameOrigin } from '../../../lib/session';

export async function GET(request) {
  const { db, role } = await portalSession();
  if (role !== 'owner') return denied(role);
  const page = Number(new URL(request.url).searchParams.get('page') || 0);
  if (!Number.isInteger(page) || page < 0 || page > 10000) return reply({ error: '페이지를 확인해 주세요.' }, 400);
  const { data, error } = await db.from('p2_accounts').select('user_id,email,decision,joined_at')
    .order('joined_at', { ascending: false }).order('user_id').range(page * 50, page * 50 + 50);
  return error ? reply({ error: '계정 목록을 불러오지 못했습니다.' }, 503)
    : reply({ rows: data.slice(0, 50), more: data.length > 50 });
}

export async function POST(request) {
  if (!sameOrigin(request)) return reply({ error: '요청 출처를 확인해 주세요.' }, 403);
  const { db, role } = await portalSession();
  if (role !== 'owner') return denied(role);
  const input = await request.json().catch(() => null);
  if (!input || typeof input.email !== 'string' || input.email.length > 254
    || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(input.id)
    || ![null, 'member', 'editor_all'].includes(input.decision)) {
    return reply({ error: '계정과 권한을 확인해 주세요.' }, 400);
  }
  const { data, error } = await db.rpc('p2_change_access', {
    target: input.id, expected_email: input.email, new_decision: input.decision,
  });
  return error || !data ? reply({ error: '이 계정의 권한을 바꾸지 못했습니다.' }, 409) : reply({ saved: true });
}
