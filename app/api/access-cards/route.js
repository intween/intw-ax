import { allRoles, denied, portalSession, reply, sameOrigin } from '../../../lib/session';
import { cleanCard } from '../../../lib/access-cards.mjs';

// 출입번호 관리(기획실/인사팀·Owner). 읽기는 프로필에서 모든 활동 사용자가 하며 DB RLS가 범위를 정한다.
export async function GET() {
  const { db, role } = await portalSession();
  if (!allRoles.includes(role)) return denied(role);
  const { data, error } = await db.from('p2_access_cards').select('access_no,employee_id,holder_name,title,department,note,registered').order('access_no');
  return error ? reply({ error: '출입번호를 불러오지 못했습니다.' }, 503) : reply({ rows: data });
}

export async function POST(request) {
  if (!sameOrigin(request)) return reply({ error: '요청 출처를 확인해 주세요.' }, 403);
  const { db, role } = await portalSession();
  if (!allRoles.includes(role)) return denied(role);
  const body = await request.json().catch(() => null);
  if (body?.action === 'delete') {
    if (!/^\d{4}$/.test(body.access_no ?? '')) return reply({ error: '출입번호를 확인해 주세요.' }, 400);
    const { error } = await db.from('p2_access_cards').delete().eq('access_no', body.access_no);
    return error ? reply({ error: '삭제하지 못했습니다.' }, 409) : reply({ saved: true });
  }
  if (!['create', 'update'].includes(body?.action)) return reply({ error: '요청을 확인해 주세요.' }, 400);
  const { row, error } = cleanCard(body.row);
  if (error) return reply({ error }, 400);
  const stamped = { ...row, updated_at: new Date().toISOString() };
  const query = body.action === 'create' ? db.from('p2_access_cards').insert(stamped) : db.from('p2_access_cards').update(stamped).eq('access_no', row.access_no);
  const { error: saveError } = await query;
  return saveError ? reply({ error: '저장하지 못했습니다. 이미 있는 번호이거나 사람 정보가 올바르지 않습니다.' }, 409) : reply({ saved: true });
}
