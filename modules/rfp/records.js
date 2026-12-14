import { UserError } from './service.js';
import { loadBaseData } from './fill-data.js';
import { readCompany } from '../certificates/store.js';

const specs = {
  staff: {
    table: 'p2_people', key: 'employee_id',
    columns: 'employee_id,name,department,position,email,work_type,employment_status,hired_on,employment_period,education_school,education_major,education_degree',
    map: (row) => ({
      id: row.employee_id, name: row.name, department: row.department, position: row.position, email: row.email || undefined,
      employed: row.employment_status === '재직', workType: row.work_type, career: row.employment_period, careerVerified: false,
      hiredOn: row.hired_on, educationSchool: row.education_school, educationMajor: row.education_major, educationDegree: row.education_degree,
    }),
  },
  performance: {
    table: 'p2_performance', key: 'record_key',
    columns: 'record_key,title,client,issuer,year,amount,category,started_on,ended_on,contract_on,contract_period,note',
    map: (row) => ({
      id: row.record_key, taskName: row.title, client: row.client || row.issuer, issuer: row.issuer, year: row.year,
      period: row.contract_period, amount: row.amount, field: row.category, summary: row.note,
      startDate: row.started_on ?? row.contract_on, endDate: row.ended_on,
    }),
  },
};

/** 만 나이(기준일 today). 생년월일이 없거나 이상하면 undefined. */
export function ageOn(birth, today = new Date()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(birth || ''));
  if (!m) return undefined;
  let age = today.getFullYear() - Number(m[1]);
  if (today.getMonth() + 1 < Number(m[2]) || (today.getMonth() + 1 === Number(m[2]) && today.getDate() < Number(m[3]))) age--;
  return age >= 0 && age < 120 ? age : undefined;
}
/**
 * 채우기 전용 보강: 휴대전화(p2_people.phone, 없으면 p2_people_private.phone)와 만 나이(p2_people_private.birth_date).
 * 생년월일은 관리자만 읽을 수 있어(RLS) 못 읽으면 나이를 비워 두고 alerts로 알린다. 이 값은 Claude에도 화면에도 보내지 않는다.
 */
export async function enrichStaff(db, staff, today = new Date()) {
  const ids = staff.map(p => p.id);
  const notes = { age: false, phone: false };
  if (!ids.length) return notes;
  const pick = async (table, columns) => { try { const { data, error } = await db.from(table).select(columns).in('employee_id', ids); return error ? null : data; } catch { return null; } };
  let phones = await pick('p2_people', 'employee_id,phone');
  if (!phones) phones = await pick('p2_people_private', 'employee_id,phone');
  const privateRows = await pick('p2_people_private', 'employee_id,birth_date');
  const phone = new Map((phones || []).map(r => [r.employee_id, r.phone])), birth = new Map((privateRows || []).map(r => [r.employee_id, r.birth_date]));
  for (const p of staff) {
    if (phone.get(p.id)) p.phone = String(phone.get(p.id));
    const age = ageOn(birth.get(p.id), today);
    if (age !== undefined) p.age = age;
  }
  notes.age = staff.some(p => p.age === undefined);
  notes.phone = staff.some(p => !p.phone);
  return notes;
}

async function readRecords(db, kind, ids) {
  if (ids?.length === 0) return [];
  const { table, key, columns, map } = specs[kind];
  const result = [];
  for (;;) {
    let query = db.from(table).select(columns).order(key).limit(250);
    if (kind === 'staff') query = query.eq('employment_status', '재직');
    if (ids) query = query.in(key, ids);
    if (result.length) query = query.gt(key, result.at(-1)[key]);
    const { data, error } = await query;
    if (error) throw new UserError('업무 자료를 불러오지 못했습니다.', 503);
    result.push(...data);
    if (data.length < 250) break;
    if (result.length > 5000) throw new UserError('후보 목록 한도를 초과했습니다.', 422);
  }
  if (!ids) return result.map(map);
  const byId = new Map(result.map((row) => [row[key], row]));
  if (ids.some((id) => !byId.has(id))) throw new UserError('선택한 항목을 다시 확인해 주세요.', 403);
  return ids.map((id) => map(byId.get(id)));
}

function requestedIds(form, field) {
  let values;
  try {
    values = JSON.parse(form.get(field) || '[]');
  } catch {
    throw new UserError('선택한 항목을 확인해 주세요.');
  }
  if (!Array.isArray(values) || values.length > 50 || new Set(values).size !== values.length
    || values.some((value) => typeof value !== 'string' || value.length < 1 || value.length > 180)) {
    throw new UserError('자료 종류별로 최대 50개 항목을 선택할 수 있습니다.');
  }
  return values;
}

export async function rfpRecords(db, action, input) {
  if (action === 'certificate') {
    const key = input.get('employeeId');
    if (typeof key !== 'string' || !key || key.length > 100) throw new UserError('발급 대상 인력을 선택하세요.');
    const { data, error } = await db.from('p2_people').select('name,department,position,hired_on')
      .eq('employee_id', key).eq('employment_status', '재직').maybeSingle();
    if (error) throw new UserError('발급 대상 인력을 조회하지 못했습니다.', 503);
    if (!data) throw new UserError('발급할 수 있는 재직 인력을 선택하세요.');
    if (!data.hired_on) throw new UserError('명부에 입사일을 입력한 뒤 발급하세요.');
    return { person: data };
  }
  if (action === 'fill-import') return { db };
  if (['fill-base', 'fill-plan', 'fill-perf', 'fill-ai'].includes(action)) {
    const company = await readCompany(db).catch(() => null);
    return { base: await loadBaseData(db, { company }) };
  }
  if (!['candidates', 'fill', 'team-plan', 'recommend', 'org', 'evaluate'].includes(action)) return {};
  const picked = action === 'fill' || action === 'team-plan';
  if (action === 'evaluate') return { staff: [], performance: [], pool: await readRecords(db, 'performance', null) };
  const [staff, performance, pool] = await Promise.all([
    readRecords(db, 'staff', picked ? requestedIds(input, 'staffIds') : null),
    action === 'org' ? [] : readRecords(db, 'performance', picked ? requestedIds(input, 'performanceIds') : null),
    // 채우기: 사람별 '주요 수행실적'을 고를 때 회사 실적 전체에서 제안요청서와 비슷한 것을 찾는다.
    picked ? readRecords(db, 'performance', null) : [],
  ]);
  const notes = picked && staff.length ? await enrichStaff(db, staff) : null;
  return { staff, performance, pool, notes };
}
