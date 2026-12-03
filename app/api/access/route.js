import { denied, portalSession, reply, sameOrigin } from '../../../lib/session';
import { emailPattern } from '../../../lib/records.mjs';

export async function GET(request) {
  const { db, role } = await portalSession();
  if (role !== 'owner') return denied(role);
  const params = new URL(request.url).searchParams;
  const page = Number(params.get('page') || 0);
  const group = params.get('group') ?? 'owner';
  if (!Number.isInteger(page) || page < 0 || page > 10000 || !['owner','editor','member','pending'].includes(group)) {
    return reply({ error: '역할과 페이지를 확인해 주세요.' }, 400);
  }
  const { data, error } = await db.rpc('p2_list_workspace_roles', { group_role: group, offset_rows: page * 50 });
  return error ? reply({ error: '계정 목록을 불러오지 못했습니다.' }, 503)
    : reply({ rows: data, more: (page + 1) * 50 < Number(data[0]?.total ?? 0) });
}

export async function POST(request) {
  if (!sameOrigin(request)) return reply({ error: '요청 출처를 확인해 주세요.' }, 403);
  const { db, role } = await portalSession();
  if (role !== 'owner') return denied(role);
  const input = await request.json().catch(() => null);
  if (!input || typeof input.email !== 'string' || input.email.length > 254
    || input.email !== input.email.toLowerCase() || !emailPattern.test(input.email)
    || !['owner', 'member', 'editor_all', 'pending'].includes(input.decision)) {
    return reply({ error: '계정과 권한을 확인해 주세요.' }, 400);
  }
  const { data, error } = await db.rpc('p2_set_workspace_role', {
    address: input.email, new_role: input.decision,
  });
  return error || !data ? reply({ error: '이 계정의 권한을 바꾸지 못했습니다.' }, 409) : reply({ saved: true });
}
