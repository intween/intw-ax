import { activeRoles, denied, portalSession, reply } from '../../../lib/session';
import { activityQuery, ACTIVITY_PAGE } from '../../../lib/activity.mjs';
import { readDisplay } from '../../../lib/display-settings.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** 활동 기록 조회. scope=me는 본인, scope=all은 Owner만(사용자 목록 포함). */
export async function GET(request) {
  const { db, role, email } = await portalSession({ readOnly: true });
  if (!activeRoles.includes(role)) return denied(role);
  const params = Object.fromEntries(new URL(request.url).searchParams);
  const owner = role === 'owner';
  if (params.scope === 'all' && !owner) return reply({ error: '전체 활동은 Owner만 볼 수 있습니다.' }, 403);
  if (!owner && !(await readDisplay(db)).activity) return reply({ error: '활동 기록이 숨김으로 설정되어 있습니다.' }, 403);
  const q = activityQuery(params, { email, owner });
  let query = db.from('p2_activity_log').select('id,created_at,user_email,action,label,file_name,format,detail')
    .order('id', { ascending: false }).limit(ACTIVITY_PAGE);
  if (q.user) query = query.eq('user_email', q.user);
  if (q.downloads) query = query.not('format', 'is', null);
  if (q.category) query = query.like('action', `${q.category}.%`);
  if (q.since) query = query.gte('created_at', q.since);
  if (q.before) query = query.lt('id', q.before);
  const { data, error } = await query;
  if (error) return reply({ error: '활동 기록을 불러오지 못했습니다.' }, 503);
  let users;
  if (q.scope === 'all' && !q.before) {
    const result = await db.rpc('p2_activity_users', { p_since: q.since });
    users = result.error ? [] : result.data;
  }
  return reply({ rows: data, next: data.length === ACTIVITY_PAGE ? data.at(-1).id : null, users, me: email, owner });
}
