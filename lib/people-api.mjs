// 인력 API 공통 도우미(서버 전용). 사진은 비공개 보관함이라 1시간짜리 서명 주소로만 보여 준다.
import { PHOTO_BUCKET } from './people-photo.mjs';

export async function withPhotoUrls(db, rows) {
  const paths = [...new Set(rows.map((row) => row.photo_path).filter(Boolean))];
  if (!paths.length) return rows.map((row) => ({ ...row, photo_url: null }));
  const { data } = await db.storage.from(PHOTO_BUCKET).createSignedUrls(paths, 3600);
  const urls = new Map((data ?? []).filter((item) => item.signedUrl).map((item) => [item.path, item.signedUrl]));
  return rows.map((row) => ({ ...row, photo_url: urls.get(row.photo_path) ?? null }));
}

/** 주소의 사번(person_key) 또는 옛 관리번호(employee_id)로 구성원을 찾는다. 목록 함수(p2_directory)가 열어 주는 범위 안에서만. */
export async function resolvePerson(db, id) {
  const { data, error } = await db.rpc('p2_directory');
  if (error) return { error };
  return { person: data.find((row) => row.person_key === id) ?? data.find((row) => row.employee_id === id) ?? null };
}

/** 이 사람을 고칠 수 있는가: 본인이거나 관리자. */
export const canEditPerson = (person, email, manage) => manage || Boolean(person.email && person.email === email);
