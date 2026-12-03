// 사용자 활동 기록. 기록 실패가 본 작업(내려받기·발급)을 막지 않는다. 이메일은 DB가 로그인 세션에서 채운다.
export const ACTIVITY_FORMATS = new Set(['hwpx', 'hwp', 'pdf', 'xlsx', 'pptx', 'zip']);

export function activityRow(entry) {
  const { action, label, fileName, format, detail } = entry ?? {};
  if (typeof action !== 'string' || !/^[a-z]+(\.[a-z_]+)+$/.test(action)) return null;
  return {
    action,
    label: String(label || '활동').slice(0, 200),
    file_name: fileName ? String(fileName).slice(0, 200) : null,
    format: ACTIVITY_FORMATS.has(format) ? format : null,
    detail: detail && typeof detail === 'object' && !Array.isArray(detail) ? detail : {},
  };
}

export async function logActivity(db, entry) {
  try {
    const row = activityRow(entry);
    if (row && typeof db?.from === 'function') await db.from('p2_activity_log').insert(row);
  } catch {}
}

export const ACTIVITY_PAGE = 50;
/** 화면 필터 이름 → action 접두어. */
export const ACTIVITY_CATEGORIES = { rfp: '제안서 도구', certificate: '증명서', workbook: '엑셀', proposal: '제안서 초안' };

/** 조회 조건을 검증한다. Owner가 아니면 언제나 본인 기록만. */
export function activityQuery(params = {}, { email, owner = false, now = Date.now() } = {}) {
  const scope = params.scope === 'all' && owner ? 'all' : 'me';
  const picked = typeof params.user === 'string' && /^[^@\s]{1,64}@[^@\s]{1,190}$/.test(params.user) ? params.user.toLowerCase() : null;
  const days = [7, 30, 90].includes(Number(params.days)) ? Number(params.days) : null;
  return {
    scope,
    user: scope === 'me' ? email ?? '' : picked,
    since: days ? new Date(now - days * 86_400_000).toISOString() : null,
    downloads: params.type === 'download',
    category: Object.hasOwn(ACTIVITY_CATEGORIES, params.type) ? params.type : null,
    before: /^[0-9]{1,18}$/.test(params.before ?? '') ? params.before : null,
  };
}
