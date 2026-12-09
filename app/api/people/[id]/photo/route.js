import { activeRoles, allRoles, denied, portalSession, reply, sameOrigin } from '../../../../../lib/session';
import { MAX_PHOTO_BYTES } from '../../../../../lib/people.mjs';
import { isJpeg, photoName, PHOTO_BUCKET } from '../../../../../lib/people-photo.mjs';
import { canEditPerson, personEmails, resolvePerson } from '../../../../../lib/people-api.mjs';

// 프로필 사진: 본인 또는 관리자. 브라우저가 JPEG 1MB 이하로 줄여 보내고, 서버가 크기·형식을 다시 확인한다.
async function guard(request, params) {
  if (!sameOrigin(request)) return { response: reply({ error: '요청 출처를 확인해 주세요.' }, 403) };
  const { id: key } = await params;
  const { db, role, email } = await portalSession();
  if (!activeRoles.includes(role)) return { response: denied(role) };
  const manage = allRoles.includes(role);
  const found = await resolvePerson(db, key);
  if (found.error || !found.person) return { response: reply({ error: '수정할 수 있는 구성원이 아닙니다.' }, 403) };
  if (!canEditPerson((await personEmails(db, found.person)).emails, email, manage)) return { response: denied(role) };
  const id = found.person.employee_id;
  return { db, id, manage };
}

async function savePath(db, id, manage, path) {
  return manage
    ? db.from('p2_people').update({ photo_path: path }).eq('employee_id', id).select('employee_id').maybeSingle()
    : db.rpc('p2_update_own_profile', { person: id, patch: { photo_path: path } });
}

export async function POST(request, { params }) {
  const g = await guard(request, params);
  if (g.response) return g.response;
  const declared = Number(request.headers.get('content-length') || 0);
  if (!declared) return reply({ error: '사진 크기를 확인할 수 없습니다.' }, 411);
  if (declared > MAX_PHOTO_BYTES + 4096) return reply({ error: '사진은 1MB 이하여야 합니다.' }, 413);
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length > MAX_PHOTO_BYTES) return reply({ error: '사진은 1MB 이하여야 합니다.' }, 413);
  if (!isJpeg(bytes)) return reply({ error: 'JPEG 사진만 올릴 수 있습니다. 화면에서 고르면 자동으로 변환됩니다.' }, 415);
  const path = photoName(g.id);
  const { error } = await g.db.storage.from(PHOTO_BUCKET).upload(path, bytes, { contentType: 'image/jpeg', upsert: true });
  if (error) return reply({ error: '사진을 저장하지 못했습니다.' }, 503);
  const saved = await savePath(g.db, g.id, g.manage, path);
  return saved.error ? reply({ error: '사진 정보를 저장하지 못했습니다.' }, 409) : reply({ saved: true });
}

export async function DELETE(request, { params }) {
  const g = await guard(request, params);
  if (g.response) return g.response;
  await g.db.storage.from(PHOTO_BUCKET).remove([photoName(g.id)]);
  const saved = await savePath(g.db, g.id, g.manage, null);
  return saved.error ? reply({ error: '사진을 지우지 못했습니다.' }, 409) : reply({ saved: true });
}
