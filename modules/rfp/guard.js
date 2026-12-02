/**
 * RFP API 접근 가드 — 통합 담당이 인증을 명시적으로 연결하기 전에는 모두 차단한다(fail-closed).
 * 연결 방법: 앱 시작 시 registerRfpAuth(async (request) => ({ userId, role: 'owner'|'editor'|'member', approved: true }) | null)
 * member는 RFP 업무 기능(전체 자료 접근 필요)에서 거부한다. 자기 데이터만 보는 정책은 통합 담당 RLS 영역이다.
 */
let resolver = null;
export function registerRfpAuth(fn) { if (typeof fn !== 'function') throw new Error('auth resolver must be a function'); resolver = fn; }
export function resetRfpAuth() { resolver = null; }
export const RFP_ROLES = ['owner', 'editor'];
export async function requireRfpAccess(request) {
  if (!resolver) return { ok: false, status: 503, code: 'AUTH_NOT_CONNECTED', message: '인증이 아직 연결되지 않아 RFP 기능이 차단되어 있습니다.' };
  let who; try { who = await resolver(request); } catch { who = null; }
  if (!who?.userId || who.approved !== true) return { ok: false, status: 401, code: 'UNAUTHENTICATED', message: '로그인과 승인이 필요합니다.' };
  if (!RFP_ROLES.includes(who.role)) return { ok: false, status: 403, code: 'FORBIDDEN', message: 'RFP 도구는 Editor 이상 권한이 필요합니다.' };
  return { ok: true, user: who };
}
