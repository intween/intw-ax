import { activeRoles, allRoles, denied, portalSession, reply, sameOrigin } from '../../../../lib/session';
import { validateRecord } from '../../../../lib/records.mjs';
import { cleanCareer, cleanPatch, SELF_FIELDS } from '../../../../lib/people.mjs';
import { canEditPerson, isSelf, normalizeEmail, personEmails, resolvePerson, withPhotoUrls } from '../../../../lib/people-api.mjs';
import { logActivity } from '../../../../lib/activity.mjs';

const EXTRA_FIELDS = ['phone', 'education_school', 'education_major', 'education_degree', 'education_graduated'];
const EXTRA_LIMITS = { phone: 40, education_school: 100, education_major: 100, education_degree: 40, education_graduated: 20 };
const PRIVATE_FIELDS = ['birth_date', 'gender', 'address', 'personal_email', 'hr_note'];
const BASE_FIELDS = ['name', 'department', 'position', 'work_type', 'employment_status', 'email', 'hired_on', 'left_on', 'employment_period'];

// 프로필 한 명(주소의 id 는 사번 INTW-0012 또는 옛 관리번호). 재직 동료의 업무 항목은 모든 활동 사용자에게,
// 생년월일·성별·주소·개인 이메일·인사 메모·주민번호(가림)는 관리자에게만 준다. 퇴사자는 관리자만 찾을 수 있다.
export async function GET(_request, { params }) {
  const { id } = await params;
  const { db, role, email } = await portalSession();
  if (!activeRoles.includes(role)) return denied(role);
  const manage = allRoles.includes(role);
  const found = await resolvePerson(db, id);
  if (found.error) return reply({ error: '프로필을 불러오지 못했습니다.' }, 503);
  if (!found.person) return reply({ error: '구성원을 찾을 수 없습니다.' }, 404);
  const eid = found.person.employee_id;
  const [withPhoto] = await withPhotoUrls(db, [found.person]);
  const [career, performance, cards, priv, rrn, mails, requests] = await Promise.all([
    db.from('p2_people_career').select('id,kind,title,organization,period_text,note,sort_order').eq('employee_id', eid).order('kind').order('sort_order').order('id'),
    db.rpc('p2_person_performance', { p_employee_id: eid }),
    db.from('p2_access_cards').select('access_no,note,registered').eq('employee_id', eid).order('access_no'),
    manage ? db.from('p2_people_private').select('*').eq('employee_id', eid).maybeSingle() : { data: null },
    manage ? db.rpc('p2_rrn_masked') : { data: null },
    personEmails(db, found.person),
    db.from('p2_email_link_requests').select('id,email,requested_at').eq('employee_id', eid).eq('status', 'pending').order('id'),
  ]);
  const self = isSelf(mails.emails, email);
  return reply({
    role, manage, self,
    // 이메일은 관리자와 본인에게만(메인 1 + 서브). 요청은 본인·Owner 에게만 보인다(RLS).
    emails: manage || self ? mails.emails : [], emailsReady: mails.ready,
    emailRequests: requests.data ?? [],
    person: withPhoto,
    career: career.data ?? [], careerReady: !career.error,
    performance: performance.data ?? [],
    accessCards: cards.data ?? [],
    private: priv.data ?? null,
    rrn: role === 'owner',          // 원문 보기는 Owner만(별도 요청 …/rrn)
    rrnMasked: manage ? (rrn.data ?? []).find((row) => row.employee_id === eid)?.masked ?? null : null,
  });
}

export async function POST(request, { params }) {
  if (!sameOrigin(request)) return reply({ error: '요청 출처를 확인해 주세요.' }, 403);
  const { id: key } = await params;
  const { db, role, email } = await portalSession();
  if (!activeRoles.includes(role)) return denied(role);
  const manage = allRoles.includes(role);
  const body = await request.json().catch(() => null);
  if (!body || typeof body.action !== 'string') return reply({ error: '요청을 확인해 주세요.' }, 400);
  const found = await resolvePerson(db, key);
  if (found.error || !found.person) return reply({ error: '수정할 수 있는 구성원이 아닙니다.' }, 403);
  const current = found.person;
  const id = current.employee_id; // 안쪽 키(관리번호)
  const mails = await personEmails(db, current);
  if (!canEditPerson(mails.emails, email, manage)) return denied(role);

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
    const priv = cleanPatch(fields, PRIVATE_FIELDS, { birth_date: 10, gender: 1, address: 200, personal_email: 254, hr_note: 1000 });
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

  // 이메일 연결: 추가·삭제·메인 지정은 관리자만(DB 도 같은 규칙). 본인은 Owner 승인 요청만 낼 수 있다. 활동 기록에는 이메일 값을 남기지 않는다.
  if (body.action.startsWith('email_')) {
    const address = body.action === 'email_decide' ? null : normalizeEmail(body.email);
    const key = current.person_key ?? id;
    const fail = (error) => reply({ error: error?.code === '23505' ? '이미 다른 구성원에 연결된 이메일입니다.' : error?.code === '23514' ? '메인 이메일은 지울 수 없습니다. 다른 이메일을 먼저 메인으로 지정해 주세요.' : '이메일 연결을 저장하지 못했습니다.' }, 409);
    const done = async (kind) => { await logActivity(db, { action: 'people.email_link', label: `이메일 연결 변경 · ${key}`, detail: { change: kind } }); return reply({ saved: true }); };
    if (body.action === 'email_decide') {
      if (role !== 'owner' || !Number.isInteger(body.request_id) || typeof body.approve !== 'boolean') return denied(role);
      const { error } = await db.rpc('p2_decide_email_link', { p_request_id: body.request_id, p_approve: body.approve });
      return error ? fail(error) : done(body.approve ? 'request_approved' : 'request_rejected');
    }
    if (!address) return reply({ error: '이메일 형식을 확인해 주세요.' }, 400);
    if (body.action === 'email_request') {
      if (manage || !isSelf(mails.emails, email)) return denied(role);
      const { error } = await db.rpc('p2_request_email_link', { p_email: address });
      return error ? fail(error) : done('request');
    }
    if (!manage) return denied(role);
    const rpc = { email_add: ['p2_add_person_email', { p_employee_id: id, p_email: address, p_make_main: body.main === true }],
      email_remove: ['p2_remove_person_email', { p_employee_id: id, p_email: address }],
      email_main: ['p2_set_main_email', { p_employee_id: id, p_email: address }] }[body.action];
    if (!rpc) return reply({ error: '요청을 확인해 주세요.' }, 400);
    const { error } = await db.rpc(rpc[0], rpc[1]);
    return error ? fail(error) : done(body.action.slice(6));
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
