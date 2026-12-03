import { activeRoles, denied, portalSession, reply, sameOrigin } from '../../../lib/session';
import { displayPatch, readDisplay } from '../../../lib/display-settings.mjs';
import { logActivity } from '../../../lib/activity.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** 화면 표시 설정. 읽기는 활성 사용자, 변경은 Owner만. */
export async function GET() {
  const { db, role } = await portalSession({ readOnly: true });
  if (!activeRoles.includes(role)) return denied(role);
  return reply(await readDisplay(db));
}

export async function POST(request) {
  if (!sameOrigin(request)) return reply({ error: '요청 출처를 확인해 주세요.' }, 403);
  const { db, role } = await portalSession();
  if (role !== 'owner') return denied(role);
  const patch = displayPatch(await request.json().catch(() => null));
  if (!patch) return reply({ error: '바꿀 설정을 확인해 주세요.' }, 400);
  const { error } = await db.from('p2_display_settings').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', true);
  if (error) return reply({ error: '설정을 저장하지 못했습니다.' }, 503);
  await logActivity(db, { action: 'settings.display', label: '표시 설정 변경', detail: patch });
  return reply(await readDisplay(db));
}
