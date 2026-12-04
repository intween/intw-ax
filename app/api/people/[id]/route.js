import { activeRoles, allRoles, denied, portalSession, reply, sameOrigin } from '../../../../lib/session';
import { validateRecord } from '../../../../lib/records.mjs';
import { cleanCareer, cleanPatch, SELF_FIELDS } from '../../../../lib/people.mjs';
import { readOwnOrManaged, withPhotoUrls } from '../../../../lib/people-api.mjs';
import { logActivity } from '../../../../lib/activity.mjs';

const EXTRA_FIELDS = ['phone', 'education_school', 'education_major', 'education_degree', 'education_graduated'];
const EXTRA_LIMITS = { phone: 40, education_school: 100, education_major: 100, education_degree: 40, education_graduated: 20 };
const PRIVATE_FIELDS = ['birth_date', 'gender', 'address', 'personal_email'];
const BASE_FIELDS = ['name', 'department', 'position', 'work_type', 'employment_status', 'email', 'hired_on', 'left_on', 'employment_period'];

// 프로필 한 명. 본인·관리자는 전체 항목, 그 밖의 사람은 목록에 나오는 공개 항목만.
export async function GET(_request, { params }) {
  const { id } = await params;
  const { db, role, email } = await portalSession();
  if (!activeRoles.includes(role)) return denied(role);
  const manage = allRoles.includes(role);
  const full = await readOwnOrManaged(db, id);
  if (full.error) return reply({ error: '프로필을 불러오지 못했습니다.' }, 503);
  let person = full.data;
  let level = 'full';
  if (!person) {
    const { data, error } = await db.rpc('p2_directory');
    if (error) return reply({ error: '프로필을 불러오지 못했습니다.' }, 503);
    person = data.find((row) => row.employee_id === id);
    level = 'basic';
    if (!person) return reply({ error: '구성원을 찾을 수 없습니다.' }, 404);
  }
  const self = Boolean(person.email) && person.email === email;
  const [withPhoto] = await withPhotoUrls(db, [person]);
  const out = { role, manage, self, level, person: withPhoto, career: [], performance: [], private: null };
  if (level === 'full') {
    const [career, performance, priv] = await Promise.all([
      db.from('p2_people_career').select('id,kind,title,organization,period_text,note,sort_order').eq('employee_id', id).order('kind').order('sort_order').order('id'),
      person.email ? db.from('p2_performance').select('record_key,title,client,year,category,contract_period').eq('owner_email', person.email).order('year', { ascending: false }).limit(200) : { data: [] },
      manage ? db.from('p2_people_private').select('birth_date,gender,address,personal_email').eq('employee_id', id).maybeSingle() : { data: null },
    ]);
    out.career = career.data ?? [];
    out.careerReady = !career.error; // 경력 표가 아직 없으면 화면에서 '준비 중' 안내
    out.performance = performance.data ?? [];
    out.private = priv.data ?? null;
    out.rrn = role === 'owner'; // 주민번호는 Owner만. 값은 별도 요청(…/rrn)으로만 받는다.
  }
  return reply(out);
}

export async function POST(request, { params }) {
  if (!sameOrigin(request)) return reply({ error: '요청 출처를 확인해 주세요.' }, 403);
  const { id } = await params;
  const { db, role, email } = await portalSession();
  if (!activeRoles.includes(role)) return denied(role);
  const manage = allRoles.includes(role);
  const body = await request.json().catch(() => null);
  if (!body || typeof body.action !== 'string') return reply({ error: '요청을 확인해 주세요.' }, 400);
  const found = await readOwnOrManaged(db, id);
  if (found.error || !found.data) return reply({ error: '수정할 수 있는 구성원이 아닙니다.' }, 403);
  const current = found.data;
  const self = Boolean(current.email) && current.email === email;
  if (!manage && !self) return denied(role);

  if (body.action === 'profile') {
    const fields = body.fields ?? {};
    if (!manage) {
      const { patch, error } = cleanPatch(fields, SELF_FIELDS, EXTRA_LIMITS);
      if (error) return reply({ error }, 400);
      const { error: rpcError } = await db.rpc('p2_update_own_profile', { person: id, patch });
      return rpcError ? reply({ error: '프로필을 저장하지 못했습니다.' }, 409) : reply({ saved: true });
    }
    // 관리자: 명부 항목 + 연락처·학력 + 비공개 인적사항
    const base = cleanPatch(fields, BASE_FIELDS, { name: 120, department: 120, position: 120, email: 254, employment_period: 120, work_type: 3, employment_status: 2, hired_on: 10, left_on: 10 });
    const extra = cleanPatch(fields, EXTRA_FIELDS, EXTRA_LIMITS);
    const priv = cleanPatch(fields, PRIVATE_FIELDS, { birth_date: 10, gender: 1, address: 200, personal_email: 254 });
    if (!base.patch && !extra.patch && !priv.patch) return reply({ error: '바꿀 내용이 없습니다.' }, 400);
    const update = { ...extra.patch };
    if (base.patch) {
      const { row, issues } = validateRecord('people', { ...current, ...base.patch, employee_id: id });
      if (issues.length) return reply({ error: issues.join(' ') }, 400);
      for (const key of BASE_FIELDS) if (key in base.patch) update[key] = row[key];
    }
    if (Object.keys(update).length) {
      const { data, error } = await db.from('p2_people').update(update).eq('employee_id', id).select('employee_id').maybeSingle();
      if (error || !data) return reply({ error: '프로필을 저장하지 못했습니다. 이메일 중복 등을 확인해 주세요.' }, 409);
    }
    if (priv.patch) {
      const p = priv.patch;
      if (p.birth_date && !/^\d{4}-\d{2}-\d{2}$/.test(p.birth_date)) return reply({ error: '생년월일을 YYYY-MM-DD 로 입력해 주세요.' }, 400);
      if (p.gender && !['남', '여'].includes(p.gender)) return reply({ error: '성별은 남 또는 여로 입력해 주세요.' }, 400);
      const { error } = await db.from('p2_people_private').upsert({ employee_id: id, ...p, updated_at: new Date().toISOString() });
      if (error) return reply({ error: '인적사항을 저장하지 못했습니다. 형식을 확인해 주세요.' }, 409);
    }
    await logActivity(db, { action: 'people.profile_edit', label: `프로필 수정 · ${current.name}`, detail: { fields: Object.keys({ ...update, ...(priv.patch ?? {}) }) } });
    return reply({ saved: true });
  }

  if (['career_add', 'career_update', 'career_delete'].includes(body.action)) {
    if (body.action === 'career_delete') {
      const { error } = await db.from('p2_people_career').delete().eq('id', Number(body.career_id)).eq('employee_id', id);
      return error ? reply({ error: '삭제하지 못했습니다.' }, 409) : reply({ saved: true });
    }
    const { row, error } = cleanCareer(body.row);
    if (error) return reply({ error }, 400);
    const query = body.action === 'career_add'
      ? db.from('p2_people_career').insert({ ...row, employee_id: id })
      : db.from('p2_people_career').update({ ...row, updated_at: new Date().toISOString() }).eq('id', Number(body.career_id)).eq('employee_id', id);
    const { error: saveError } = await query;
    return saveError ? reply({ error: '저장하지 못했습니다. 경력 기능이 준비되었는지 확인해 주세요.' }, 409) : reply({ saved: true });
  }
  return reply({ error: '요청을 확인해 주세요.' }, 400);
}
