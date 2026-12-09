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

/** 이메일 정규화(lower+trim). 맞지 않는 형태면 null. */
export function normalizeEmail(value) {
  const text = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return text.length <= 254 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(text) ? text : null;
}

/** 이 사람에 연결된 이메일(메인 먼저). 이메일 표가 아직 없으면(마이그레이션 전) 명부 이메일 하나로 대신한다. */
export async function personEmails(db, person) {
  const { data, error } = await db.from('p2_people_emails').select('email,is_primary').eq('employee_id', person.employee_id)
    .order('is_primary', { ascending: false }).order('email');
  if (error) return { ready: false, emails: person.email ? [{ email: person.email, is_primary: true }] : [] };
  return { ready: true, emails: data ?? [] };
}

/** 로그인 이메일이 이 사람의 메인/서브 이메일 중 하나인가(본인 판정). */
export const isSelf = (emails, email) => Boolean(email) && emails.some((row) => row.email === email);

/** 이 사람을 고칠 수 있는가: 본인(연결된 이메일 어느 것이든)이거나 관리자. */
export const canEditPerson = (emails, email, manage) => manage || isSelf(emails, email);
