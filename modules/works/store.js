/**
 * 내 작업함(p2_works + 비공개 버킷 p2-works). 제안서 도구에서 열거나 만든 파일을 보관해 다른 탭에서 바로 이어 쓴다.
 * 파일 본문은 서버를 거치지 않는다: 서명된 URL로 브라우저가 바로 올리고 받는다(Vercel 요청 한도 회피).
 * 본인 것은 본인만, 전체는 Owner만 본다(RLS). 저장 경로는 <사용자 id>/<id>.<확장자>.
 */
export const BUCKET = 'p2-works';
export const TABLE = 'p2_works';
export const WORK_KINDS = Object.freeze({ rfp: '제안요청서', form: '채운 서식', plan: '세부계획안' });
export const WORK_LIMIT = 50 * 1024 * 1024;
const EXTENSIONS = ['hwp', 'hwpx', 'pdf'];
const ID = /^[a-z0-9-]{6,40}$/;
const UID = /^[0-9a-f-]{36}$/;
export class WorkError extends Error { constructor(message, status = 400) { super(message); this.status = status; } }

const extensionOf = name => String(name || '').split('.').at(-1).toLowerCase();
export function cleanWorkName(name) {
  const value = String(name ?? '').replace(/[\\/:*?"<>|\u0000-\u001F]/g, '').trim().slice(0, 160);
  if (!value || !EXTENSIONS.includes(extensionOf(value))) throw new WorkError('HWP·HWPX·PDF 파일만 작업함에 둘 수 있습니다.');
  return value;
}
const cleanNote = note => (note ? String(note).replace(/[\u0000-\u001F]/g, ' ').trim().slice(0, 300) || null : null);
const kinds = value => String(value || '').split(',').filter(k => Object.hasOwn(WORK_KINDS, k));

function shape(row, me, names) {
  return {
    id: row.id, kind: row.kind, name: row.name, note: row.note || '', size: Number(row.size) || 0, createdAt: row.created_at,
    mine: row.user_id === me, by: names.get(row.user_email) || String(row.user_email || '').split('@')[0],
  };
}

/** 목록(최근 순). scope 'all'은 Owner만 의미가 있다(RLS가 다른 사람 것을 막는다). 저장 경로는 내보내지 않는다. */
export async function listWorks(db, { userId, kind, scope = 'me', limit = 60 } = {}) {
  let query = db.from(TABLE).select('id,kind,name,note,size,user_id,user_email,created_at').order('created_at', { ascending: false }).limit(Math.min(200, limit));
  if (scope !== 'all') query = query.eq('user_id', userId);
  const wanted = kinds(kind);
  if (wanted.length) query = query.in('kind', wanted);
  const { data, error } = await query;
  if (error) throw new WorkError('작업함을 읽지 못했습니다.', 503);
  const emails = [...new Set((data ?? []).map(r => r.user_email))];
  const names = new Map();
  if (emails.length) {
    const people = await db.from('p2_people').select('name,email').in('email', emails).then(r => r, () => ({}));
    for (const p of people?.data ?? []) if (p.email && p.name) names.set(String(p.email).toLowerCase(), p.name);
  }
  return (data ?? []).map(row => shape(row, userId, names));
}

async function findWork(db, id) {
  if (!ID.test(String(id || ''))) return null;
  const { data, error } = await db.from(TABLE).select('id,kind,name,path,size,user_id').eq('id', id).maybeSingle();
  if (error) throw new WorkError('작업함 파일을 찾지 못했습니다.', 503);
  return data;
}

/** 받기용 10분짜리 서명 URL. */
export async function workUrl(db, id) {
  const entry = await findWork(db, id);
  if (!entry) throw new WorkError('작업함 파일을 찾지 못했습니다.', 404);
  const { data, error } = await db.storage.from(BUCKET).createSignedUrl(entry.path, 600);
  if (error || !data?.signedUrl) throw new WorkError('작업함 파일을 열지 못했습니다.', 503);
  return { url: data.signedUrl, name: entry.name, size: Number(entry.size) || 0, kind: entry.kind };
}

/** 저장 1단계: 올릴 자리(본인 폴더)와 서명된 업로드 URL. */
export async function startWork(db, { userId, kind, name, size }, { now = Date.now(), random = Math.random } = {}) {
  if (!UID.test(String(userId || ''))) throw new WorkError('로그인 정보를 확인해 주세요.', 401);
  if (!Object.hasOwn(WORK_KINDS, kind)) throw new WorkError('작업 종류를 확인해 주세요.');
  const clean = cleanWorkName(name);
  if (!Number.isFinite(size) || size <= 0 || size > WORK_LIMIT) throw new WorkError('작업함에는 50MB 이하 파일만 둘 수 있습니다.');
  const id = `${now.toString(36)}-${Math.floor(random() * 36 ** 6).toString(36).padStart(6, '0')}`;
  const path = `${userId}/${id}.${extensionOf(clean)}`;
  const { data, error } = await db.storage.from(BUCKET).createSignedUploadUrl(path);
  if (error || !data?.signedUrl) throw new WorkError('작업함에 저장할 자리를 만들지 못했습니다.', 503);
  return { id, url: data.signedUrl };
}

/**
 * 저장 2단계: 올라간 파일을 확인하고 목록에 넣는다.
 * 제안요청서(rfp)는 같은 이름이면 새 것으로 바꾼다(같은 문서를 여러 번 열어도 하나만). 만든 결과(form·plan)는 판마다 남긴다.
 */
export async function commitWork(db, { userId, id, kind, name, size, note }) {
  const clean = cleanWorkName(name);
  if (!UID.test(String(userId || '')) || !ID.test(String(id || '')) || !Object.hasOwn(WORK_KINDS, kind)) throw new WorkError('저장 정보를 확인해 주세요.');
  const file = `${id}.${extensionOf(clean)}`, path = `${userId}/${file}`;
  const folder = await db.storage.from(BUCKET).list(userId, { search: `${id}.`, limit: 5 });
  if (folder.error || !folder.data?.some(f => f.name === file)) throw new WorkError('올린 파일을 찾지 못했습니다. 다시 저장해 주세요.', 409);
  const old = kind === 'rfp' ? await db.from(TABLE).select('id,path').eq('user_id', userId).eq('kind', kind).eq('name', clean) : { data: [] };
  const { data, error } = await db.from(TABLE).insert({ id, kind, name: clean, note: cleanNote(note), path, size: Number(size) || 0 })
    .select('id,kind,name,note,size,user_id,user_email,created_at').single();
  if (error) throw new WorkError('작업함 목록에 넣지 못했습니다.', 503);
  for (const row of old.data ?? []) { await db.from(TABLE).delete().eq('id', row.id); await db.storage.from(BUCKET).remove([row.path]); }
  return shape(data, userId, new Map());
}

export async function removeWork(db, id) {
  const entry = await findWork(db, id);
  if (!entry) return { removed: false };
  const { error } = await db.from(TABLE).delete().eq('id', id);
  if (error) throw new WorkError('작업함에서 지우지 못했습니다.', 503);
  await db.storage.from(BUCKET).remove([entry.path]);
  return { removed: true };
}
