/**
 * 예시 문서(테스트·시연용 제안요청서·세부계획안) 비공개 저장소 p2-samples.
 * 실제 문서는 git에 두지 않고 이 버킷에만 둔다. 활성 사용자는 읽기, Owner만 등록·삭제(마이그레이션의 정책).
 * 파일 본문은 서버를 거치지 않는다: 서명된 URL로 브라우저가 바로 올리고 내려받는다(Vercel 요청 한도 4.5MB 회피).
 * 저장 경로는 ASCII(kind/시각-난수.확장자)로 하고, 한글 표시 이름은 manifest.json에 둔다.
 */
export const BUCKET = 'p2-samples';
export const SAMPLE_KINDS = Object.freeze({ rfp: '제안요청서', plan: '세부계획안' });
export const SAMPLE_LIMIT = 50 * 1024 * 1024;
const MANIFEST = 'manifest.json';
const EXTENSIONS = ['hwp', 'hwpx', 'pdf'];
export class SampleError extends Error { constructor(message, status = 400) { super(message); this.status = status; } }

const missing = error => /not.?found|no such|404|does not exist/i.test(`${error?.message} ${error?.statusCode} ${error?.status}`);
const extensionOf = name => String(name || '').split('.').at(-1).toLowerCase();

export function cleanName(name) {
  const value = String(name ?? '').replace(/[\\/:*?"<>|\u0000-\u001F]/g, '').trim().slice(0, 120);
  if (!value || !EXTENSIONS.includes(extensionOf(value))) throw new SampleError('HWP·HWPX·PDF 파일만 예시로 등록할 수 있습니다.');
  return value;
}
export function validEntry(entry) {
  return entry && typeof entry.id === 'string' && /^[a-z0-9-]{6,40}$/.test(entry.id) && Object.hasOwn(SAMPLE_KINDS, entry.kind)
    && typeof entry.path === 'string' && entry.path.startsWith(`${entry.kind}/`) && typeof entry.name === 'string';
}

export async function readManifest(db) {
  const { data, error } = await db.storage.from(BUCKET).download(MANIFEST);
  if (error) { if (missing(error)) return []; throw new SampleError('예시 문서 목록을 읽지 못했습니다.', 503); }
  try { const list = JSON.parse(await data.text()); return Array.isArray(list) ? list.filter(validEntry) : []; } catch { return []; }
}
async function writeManifest(db, list) {
  const body = new TextEncoder().encode(JSON.stringify(list));
  const { error } = await db.storage.from(BUCKET).upload(MANIFEST, body, { upsert: true, contentType: 'application/json' });
  if (error) throw new SampleError('예시 문서 목록을 저장하지 못했습니다. Owner 권한을 확인해 주세요.', 503);
}

/** 목록(종류별). 경로는 내보내지 않는다. */
export async function listSamples(db, kind) {
  const list = await readManifest(db);
  return list.filter(e => !kind || e.kind === kind).map(({ id, kind: k, name, size, addedAt }) => ({ id, kind: k, name, size, addedAt }));
}

/** 내려받기용 10분짜리 서명 URL. */
export async function sampleUrl(db, id) {
  const entry = (await readManifest(db)).find(e => e.id === id);
  if (!entry) throw new SampleError('예시 문서를 찾지 못했습니다.', 404);
  const { data, error } = await db.storage.from(BUCKET).createSignedUrl(entry.path, 600);
  if (error || !data?.signedUrl) throw new SampleError('예시 문서를 열지 못했습니다.', 503);
  return { url: data.signedUrl, name: entry.name, size: entry.size };
}

/** 등록 1단계(Owner): 올릴 자리와 서명된 업로드 URL. */
export async function startUpload(db, { kind, name, size }, { now = Date.now(), random = Math.random } = {}) {
  if (!Object.hasOwn(SAMPLE_KINDS, kind)) throw new SampleError('예시 종류를 확인해 주세요.');
  const clean = cleanName(name);
  if (!Number.isFinite(size) || size <= 0 || size > SAMPLE_LIMIT) throw new SampleError('예시 문서는 50MB 이하만 등록할 수 있습니다.');
  const id = `${now.toString(36)}-${Math.floor(random() * 36 ** 6).toString(36).padStart(6, '0')}`;
  const path = `${kind}/${id}.${extensionOf(clean)}`;
  const { data, error } = await db.storage.from(BUCKET).createSignedUploadUrl(path);
  if (error || !data?.signedUrl) throw new SampleError('업로드 자리를 만들지 못했습니다. Owner 권한을 확인해 주세요.', 503);
  return { id, path, url: data.signedUrl };
}

/** 등록 2단계(Owner): 올라간 파일을 확인하고 목록에 넣는다. 같은 이름·종류가 있으면 바꾼다(예전 파일은 지움). */
export async function commitUpload(db, { id, kind, name, size }) {
  const clean = cleanName(name);
  const entry = { id: String(id || ''), kind, name: clean, size: Number(size) || 0, addedAt: new Date().toISOString(), path: `${kind}/${id}.${extensionOf(clean)}` };
  if (!validEntry(entry)) throw new SampleError('등록 정보를 확인해 주세요.');
  const folder = await db.storage.from(BUCKET).list(kind, { search: `${id}.` , limit: 5 });
  if (folder.error || !folder.data?.some(f => f.name === entry.path.slice(kind.length + 1))) throw new SampleError('올린 파일을 찾지 못했습니다. 다시 올려 주세요.', 409);
  const list = await readManifest(db);
  const replaced = list.filter(e => e.kind === kind && e.name === clean);
  if (replaced.length) await db.storage.from(BUCKET).remove(replaced.map(e => e.path));
  await writeManifest(db, [...list.filter(e => !replaced.includes(e)), entry].slice(-40));
  return { id: entry.id, kind, name: clean, size: entry.size, addedAt: entry.addedAt };
}

export async function removeSample(db, id) {
  const list = await readManifest(db), entry = list.find(e => e.id === id);
  if (!entry) return { removed: false };
  const { error } = await db.storage.from(BUCKET).remove([entry.path]);
  if (error) throw new SampleError('예시 문서를 지우지 못했습니다.', 503);
  await writeManifest(db, list.filter(e => e !== entry));
  return { removed: true };
}
