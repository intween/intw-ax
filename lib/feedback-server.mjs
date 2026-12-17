// 의견 보내기 서버 도우미: Supabase Edge Function(feedback-claude) 부르기, 캡처 주소 만들기.
// 연동 키는 이 서버에 오지 않는다. Edge Function이 DB Vault에서 직접 꺼내 쓴다.

export async function callFeedbackJob(db, body) {
  const { data } = await db.auth.getSession();
  const token = data?.session?.access_token;
  if (!token || !process.env.SUPABASE_URL) return { error: 'NO_SESSION' };
  try {
    const res = await fetch(`${process.env.SUPABASE_URL}/functions/v1/feedback-claude`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, apikey: process.env.SUPABASE_PUBLISHABLE_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(body?.action === 'check' ? 45000 : 15000),
    });
    return await res.json().catch(() => ({ error: 'BAD_RESPONSE' }));
  } catch {
    return { error: 'UNREACHABLE' };
  }
}

// 비공개 저장소의 캡처를 10분짜리 주소로 바꿔 붙인다.
export async function withShotUrls(db, rows) {
  const paths = rows.map(row => row.screenshot_path).filter(Boolean);
  if (!paths.length) return rows;
  const { data } = await db.storage.from('p2-feedback').createSignedUrls(paths, 600);
  const map = new Map((data || []).filter(item => item.signedUrl).map(item => [item.path, item.signedUrl]));
  return rows.map(row => ({ ...row, screenshot_url: row.screenshot_path ? map.get(row.screenshot_path) ?? null : null }));
}

// 수정안은 나왔는데 PR이 아직인 의견(answered, 또는 5분 넘게 멈춘 PR 작업)을 이어서 처리하게 한다.
export async function nudgePending(db, rows) {
  const now = Date.now();
  const waiting = rows.filter(row => row.claude_status === 'answered'
    || (row.claude_status === 'pr_running' && row.claude_updated_at && now - Date.parse(row.claude_updated_at) > 5 * 60 * 1000)).slice(0, 3);
  await Promise.all(waiting.map(row => callFeedbackJob(db, { action: 'pr', id: row.id })));
}
