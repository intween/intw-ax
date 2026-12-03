/**
 * 비공개 Storage 버킷(certificate-templates) 접근. 실제 양식·샘플 문구·직인은 저장소(git)에 두지 않고
 * 이 버킷에만 둔다. 정책은 Owner에게만 읽기/쓰기를 허용한다(마이그레이션 참고).
 * 모든 함수는 로그인 세션의 Supabase 클라이언트(db)를 받는다. 서비스 키는 쓰지 않는다.
 */
export const BUCKET = 'certificate-templates';
export const KINDS = ['employment', 'career'];
export class StoreError extends Error { constructor(message, status = 503) { super(message); this.status = status; } }

const missing = error => /not.?found|no such|404|does not exist/i.test(`${error?.message} ${error?.statusCode} ${error?.status}`);
const templatePath = kind => `${kind}/template.hwpx`, mappingPath = kind => `${kind}/mapping.json`;

async function read(db, path) {
  const { data, error } = await db.storage.from(BUCKET).download(path);
  if (error) { if (missing(error)) return null; throw new StoreError('양식 저장소를 읽지 못했습니다. 잠시 후 다시 시도해 주세요.'); }
  return new Uint8Array(await data.arrayBuffer());
}
async function write(db, path, bytes, contentType) {
  const { error } = await db.storage.from(BUCKET).upload(path, bytes, { upsert: true, contentType });
  if (error) throw new StoreError('양식 저장소에 저장하지 못했습니다. Owner 권한과 저장소 설정을 확인해 주세요.');
}
async function readJson(db, path, fallback) {
  const bytes = await read(db, path); if (!bytes) return fallback;
  try { return JSON.parse(new TextDecoder().decode(bytes)); } catch { return fallback; }
}
const writeJson = (db, path, value) => write(db, path, new TextEncoder().encode(JSON.stringify(value)), 'application/json');

export const defaultCompany = Object.freeze({ name: '주식회사 인트윈', ceo: '', address: '' });
export function sealType(bytes) {
  if (bytes?.[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png';
  if (bytes?.[0] === 0xff && bytes[1] === 0xd8) return 'jpg';
  return null;
}

export async function readTemplate(db, kind) {
  const [bytes, mapping] = await Promise.all([read(db, templatePath(kind)), readJson(db, mappingPath(kind), {})]);
  return bytes ? { bytes, mapping } : null;
}
export const saveTemplate = async (db, kind, bytes) => { await write(db, templatePath(kind), bytes, 'application/octet-stream'); await writeJson(db, mappingPath(kind), {}); };
export const saveMapping = (db, kind, mapping) => writeJson(db, mappingPath(kind), mapping);
export async function removeTemplate(db, kind) {
  const { error } = await db.storage.from(BUCKET).remove([templatePath(kind), mappingPath(kind)]);
  if (error) throw new StoreError('양식을 삭제하지 못했습니다.');
}
export async function readCompany(db) { return { ...defaultCompany, ...(await readJson(db, 'company.json', {})) }; }
export const saveCompany = (db, company) => writeJson(db, 'company.json', company);
export async function readSeal(db) { const bytes = await read(db, 'seal.bin'); const type = sealType(bytes); return type ? { bytes, type } : null; }
export const saveSeal = (db, bytes) => write(db, 'seal.bin', bytes, 'application/octet-stream');
export async function removeSeal(db) {
  const { error } = await db.storage.from(BUCKET).remove(['seal.bin']);
  if (error) throw new StoreError('직인을 삭제하지 못했습니다.');
}
/** 어떤 파일이 있는지(내용 없이) — 설정 화면 상태 표시용. */
export async function listPresence(db) {
  const names = async prefix => {
    const { data, error } = await db.storage.from(BUCKET).list(prefix, { limit: 20 });
    if (error) throw new StoreError('양식 저장소를 읽지 못했습니다. 잠시 후 다시 시도해 주세요.');
    return new Map((data ?? []).map(f => [f.name, f.updated_at ?? f.created_at ?? null]));
  };
  const [root, employment, career] = await Promise.all([names(''), names('employment'), names('career')]);
  return { seal: root.has('seal.bin'), employment: employment.get('template.hwpx') ?? null, career: career.get('template.hwpx') ?? null,
    hasEmployment: employment.has('template.hwpx'), hasCareer: career.has('template.hwpx') };
}
