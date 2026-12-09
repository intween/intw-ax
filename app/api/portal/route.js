import { activeRoles, allRoles, denied, portalSession, reply, sameOrigin } from '../../../lib/session';
import { internalPattern } from '../../../lib/records.mjs';

// 이메일(메인·서브)로 명부 이름·부서를 찾는다. 이메일 표가 아직 없으면 예전 방식으로.
async function suggest(db, email) {
  const link = await db.from('p2_people_emails').select('employee_id').eq('email', email).maybeSingle();
  if (link.data) return db.from('p2_people').select('name,department').eq('employee_id', link.data.employee_id).maybeSingle();
  return db.from('p2_people').select('name,department').eq('email', email).maybeSingle();
}

export async function GET() {
  const { db, role, id, email } = await portalSession();
  if (role === 'unavailable') return denied(role);
  if (!activeRoles.includes(role)) return reply({ role });

  const [profile, suggestion] = await Promise.all([
    db.from('p2_accounts').select('display_name,department').eq('user_id', id).single(),
    internalPattern.test(email)
      ? suggest(db, email)
      : Promise.resolve({ data: null }),
  ]);
  if (profile.error || suggestion.error) return reply({ error: '프로필을 불러오지 못했습니다.' }, 503);
  return reply({ role, email, profile: profile.data, suggestion: suggestion.data, manage: allRoles.includes(role) });
}

export async function POST(request) {
  if (!sameOrigin(request)) return reply({ error: '요청 출처를 확인해 주세요.' }, 403);
  const { db, role, id } = await portalSession();
  if (!activeRoles.includes(role)) return denied(role);
  const body = await request.json().catch(() => null);
  const fields = ['display_name', 'department'];
  if (!body || fields.some((key) => typeof body[key] !== 'string' || body[key].trim().length > 120)) {
    return reply({ error: '프로필 입력을 확인해 주세요.' }, 400);
  }
  const update = Object.fromEntries(fields.map((key) => [key, body[key].trim() || null]));
  const { data, error } = await db.from('p2_accounts').update(update).eq('user_id', id).select('user_id').maybeSingle();
  return error || !data ? reply({ error: '프로필을 저장하지 못했습니다.' }, 409) : reply({ saved: true });
}
