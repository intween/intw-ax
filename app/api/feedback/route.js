import { activeRoles, allRoles, denied, portalSession, reply, sameOrigin } from '../../../lib/session';
import { KIND_LABEL, MAX_MESSAGE, SHOT_MAX_BYTES, SHOT_TYPES, STATUS_LABEL } from '../../../lib/feedback.mjs';
import { callFeedbackJob, nudgePending, withShotUrls } from '../../../lib/feedback-server.mjs';

export const dynamic = 'force-dynamic';

const COLUMNS = 'id,user_id,author_name,author_email,kind,message,page,urgent,screenshot_path,status,admin_note,claude_status,claude_summary,claude_patch,pr_url,claude_error,claude_model,claude_started_at,claude_updated_at,claude_attempts,created_at,updated_at';
const MINE = 'id,kind,message,page,urgent,screenshot_path,status,claude_status,claude_updated_at,created_at';
const missing = error => ['42P01', 'PGRST205', 'PGRST202', '42883'].includes(error?.code);

// GET ?scope=mine  내가 보낸 의견 / ?scope=all  모든 의견(관리자)
export async function GET(request) {
  const { db, role } = await portalSession();
  if (!activeRoles.includes(role)) return denied(role);
  const all = new URL(request.url).searchParams.get('scope') === 'all';
  if (all && !allRoles.includes(role)) return denied('forbidden');
  const { data: claims } = await db.auth.getClaims();
  let query = db.from('p2_feedback').select(all ? COLUMNS : MINE).order('created_at', { ascending: false }).limit(all ? 300 : 100);
  if (!all) query = query.eq('user_id', claims?.claims?.sub);
  const { data, error } = await query;
  if (error) return reply({ error: missing(error) ? '의견 보내기 기능이 아직 준비 중입니다.' : '의견을 불러오지 못했습니다.' }, missing(error) ? 501 : 503);
  const rows = data || [];
  await nudgePending(db, rows);
  return reply({ rows: await withShotUrls(db, rows) });
}

// POST multipart: kind, message, page, urgent('1'), image(선택)
export async function POST(request) {
  if (!sameOrigin(request)) return reply({ error: '요청 출처를 확인해 주세요.' }, 403);
  const { db, role, id: userId } = await portalSession();
  if (!activeRoles.includes(role)) return denied(role);
  const form = await request.formData().catch(() => null);
  if (!form) return reply({ error: '보낸 내용을 읽지 못했습니다.' }, 400);
  const message = String(form.get('message') ?? '').trim();
  if (!message || message.length > MAX_MESSAGE) return reply({ error: `의견은 1~${MAX_MESSAGE}자로 적어 주세요.` }, 400);
  const kind = KIND_LABEL[form.get('kind')] ? form.get('kind') : 'idea';
  const page = String(form.get('page') ?? '').slice(0, 200) || null;
  const urgent = form.get('urgent') === '1';
  let screenshot_path = null;
  const image = form.get('image');
  if (image && typeof image === 'object' && image.size > 0) {
    if (!SHOT_TYPES.includes(image.type) || image.size > SHOT_MAX_BYTES) return reply({ error: '캡처는 1.5MB 이하 이미지(JPG·PNG·WEBP)만 붙일 수 있어요.' }, 400);
    const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[image.type];
    const path = `${userId}/shot-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const { error } = await db.storage.from('p2-feedback').upload(path, image, { contentType: image.type, upsert: false });
    if (error) return reply({ error: '화면 캡처를 올리지 못했어요. 캡처 없이 보내거나 잠시 후 다시 시도해 주세요.' }, 503);
    screenshot_path = path;
  }
  const { data, error } = await db.from('p2_feedback').insert({ kind, message, page, urgent, screenshot_path }).select(MINE).single();
  if (error) return reply({ error: missing(error) ? '의견 보내기 기능이 아직 준비 중입니다.' : '의견을 보내지 못했습니다. 잠시 후 다시 시도해 주세요.' }, missing(error) ? 501 : 503);
  let row = data;
  if (row.urgent && row.claude_status === 'queued') {
    const job = await callFeedbackJob(db, { action: 'run', id: row.id });
    if (job?.state && job.state !== 'started') row = { ...row, claude_status: job.state === 'limited' ? 'limited' : job.state === 'no_key' ? 'no_key' : row.claude_status };
    else if (job?.state === 'started') row = { ...row, claude_status: 'running' };
  }
  return reply({ row });
}

// PATCH { id, status?, admin_note? } 관리자: 처리 상태·메모
export async function PATCH(request) {
  if (!sameOrigin(request)) return reply({ error: '요청 출처를 확인해 주세요.' }, 403);
  const { db, role } = await portalSession();
  if (!allRoles.includes(role)) return denied(role);
  const body = await request.json().catch(() => null);
  const patch = {};
  if (body?.status !== undefined) { if (!STATUS_LABEL[body.status]) return reply({ error: '상태를 확인해 주세요.' }, 400); patch.status = body.status; }
  if (body?.admin_note !== undefined) {
    if (body.admin_note !== null && (typeof body.admin_note !== 'string' || body.admin_note.length > 1000)) return reply({ error: '메모는 1000자까지예요.' }, 400);
    patch.admin_note = body.admin_note?.trim() || null;
  }
  if (typeof body?.id !== 'string' || !Object.keys(patch).length) return reply({ error: '바꿀 내용을 확인해 주세요.' }, 400);
  const { data, error } = await db.from('p2_feedback').update(patch).eq('id', body.id).select('id,status,admin_note').single();
  if (error) return reply({ error: '저장하지 못했습니다.' }, 503);
  return reply({ row: data });
}

// DELETE ?id=… 관리자: 의견 삭제
export async function DELETE(request) {
  if (!sameOrigin(request)) return reply({ error: '요청 출처를 확인해 주세요.' }, 403);
  const { db, role } = await portalSession();
  if (!allRoles.includes(role)) return denied(role);
  const id = new URL(request.url).searchParams.get('id');
  if (!id) return reply({ error: '지울 의견을 확인해 주세요.' }, 400);
  const { data, error } = await db.from('p2_feedback').delete().eq('id', id).select('screenshot_path');
  if (error) return reply({ error: '지우지 못했습니다.' }, 503);
  const shots = (data || []).map(row => row.screenshot_path).filter(Boolean);
  if (shots.length) await db.storage.from('p2-feedback').remove(shots);
  return reply({ deleted: data?.length ?? 0 });
}
