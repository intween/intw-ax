// 인력 API 공통 도우미(서버 전용). 사진은 비공개 보관함이라 1시간짜리 서명 주소로만 보여 준다.
import { PHOTO_BUCKET } from './people-photo.mjs';

export async function withPhotoUrls(db, rows) {
  const paths = [...new Set(rows.map((row) => row.photo_path).filter(Boolean))];
  if (!paths.length) return rows.map((row) => ({ ...row, photo_url: null }));
  const { data } = await db.storage.from(PHOTO_BUCKET).createSignedUrls(paths, 3600);
  const urls = new Map((data ?? []).filter((item) => item.signedUrl).map((item) => [item.path, item.signedUrl]));
  return rows.map((row) => ({ ...row, photo_url: urls.get(row.photo_path) ?? null }));
}

/** 이 사람의 명부 행을 읽을 수 있는가(= 본인이거나 관리자). RLS가 결정한다. */
export async function readOwnOrManaged(db, id) {
  return db.from('p2_people').select('*').eq('employee_id', id).maybeSingle();
}
