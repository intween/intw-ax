import { activeRoles, denied, portalSession, reply } from '../../../lib/session';
import { withPhotoUrls } from '../../../lib/people-api.mjs';

// 구성원 목록. 공개 항목만(p2_directory). 퇴사자는 관리자에게만 나온다.
export async function GET() {
  const { db, role } = await portalSession();
  if (!activeRoles.includes(role)) return denied(role);
  const { data, error } = await db.rpc('p2_directory');
  if (error) {
    const pending = error.code === 'PGRST202' || error.code === '42883';
    return reply({ error: pending ? '구성원 목록 기능이 아직 준비 중입니다. (데이터베이스 업데이트 필요)' : '구성원 목록을 불러오지 못했습니다.' }, pending ? 501 : 503);
  }
  return reply({ rows: await withPhotoUrls(db, data) });
}
