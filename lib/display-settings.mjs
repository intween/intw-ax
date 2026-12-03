/** 화면 표시 설정(Owner가 켜고 끔). 기록 자체는 계속 남고 화면에서만 숨긴다. 읽지 못하면 모두 보이는 기본값. */
export const displayDefaults = { certificateHistory: true, activity: true };

export async function readDisplay(db) {
  try {
    const { data, error } = await db.from('p2_display_settings').select('show_certificate_history,show_activity').maybeSingle();
    if (error || !data) return { ...displayDefaults };
    return { certificateHistory: data.show_certificate_history !== false, activity: data.show_activity !== false };
  } catch { return { ...displayDefaults }; }
}

/** 요청 본문 → DB 열. 바꿀 값이 없으면 null. */
export function displayPatch(body) {
  const out = {};
  if (typeof body?.certificateHistory === 'boolean') out.show_certificate_history = body.certificateHistory;
  if (typeof body?.activity === 'boolean') out.show_activity = body.activity;
  return Object.keys(out).length ? out : null;
}
