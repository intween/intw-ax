// 인력 화면의 순수 계산 모음(서버·브라우저 공용, DB 접근 없음). 테스트: tests/portal/people-logic.test.mjs

export const MAX_PHOTO_BYTES = 1024 * 1024; // 프로필 사진 1MB 한도(브라우저에서 줄이고, 서버에서 다시 확인)
export const UNASSIGNED = '부서 미지정';
export const CAREER_KINDS = ['경력', '자격', '교육', '수상', '기타'];

const norm = (value) => String(value ?? '').toLocaleLowerCase('ko').trim();

/** 구성원 목록 검색·필터. 검색어는 이름·부서·직위·이메일에 맞춘다. */
export function filterPeople(rows, { q = '', department = '', position = '', status = '', workType = '' } = {}) {
  const needle = norm(q);
  return rows.filter((row) =>
    (!needle || [row.name, row.department, row.position, row.email].some((value) => norm(value).includes(needle)))
    && (!department || (row.department?.trim() || UNASSIGNED) === department)
    && (!position || row.position === position)
    && (!status || row.employment_status === status)
    && (!workType || row.work_type === workType));
}

/** 필터 선택지(중복 제거, 가나다순). */
export function optionsOf(rows, key) {
  const values = rows.map((row) => (key === 'department' ? row.department?.trim() || UNASSIGNED : row[key])).filter(Boolean);
  return [...new Set(values)].sort((a, b) => a.localeCompare(b, 'ko'));
}

const byOrder = (a, b) => (a.sort_order ?? 1e9) - (b.sort_order ?? 1e9) || String(a.name).localeCompare(String(b.name), 'ko');

/** 부서별 칸. 반환: [{ department, people: [...] }] — 칸은 가나다순(미지정은 맨 뒤), 칸 안은 순서값→이름. */
export function toColumns(rows, extraDepartments = []) {
  const map = new Map(extraDepartments.map((name) => [name, []]));
  for (const row of rows) {
    const key = row.department?.trim() || UNASSIGNED;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(row);
  }
  return [...map.entries()]
    .sort(([a], [b]) => (a === UNASSIGNED) - (b === UNASSIGNED) || a.localeCompare(b, 'ko'))
    .map(([department, people]) => ({ department, people: people.sort(byOrder) }));
}

/** 한 사람을 다른 칸(또는 같은 칸의 다른 자리)으로 옮긴 새 칸 목록. 끌어놓기·키보드 이동이 함께 쓴다. */
export function moveCard(columns, employeeId, toDepartment, toIndex) {
  let moving = null;
  const stripped = columns.map((column) => ({
    ...column,
    people: column.people.filter((person) => {
      if (person.employee_id !== employeeId) return true;
      moving = person;
      return false;
    }),
  }));
  if (!moving) return columns;
  const target = stripped.find((column) => column.department === toDepartment);
  if (!target) return columns;
  const index = Math.max(0, Math.min(toIndex, target.people.length));
  target.people.splice(index, 0, { ...moving, department: toDepartment === UNASSIGNED ? null : toDepartment });
  return stripped;
}

/** 부서 이름 바꾸기: 칸 안 사람 모두 새 이름으로. 이미 있는 부서 이름이면 그 칸 뒤에 합친다. 미지정 칸은 못 바꿈. */
export function renameColumn(columns, from, to) {
  const name = String(to ?? '').trim();
  if (!name || name.length > 120 || from === UNASSIGNED || name === UNASSIGNED || name === from) return columns;
  const source = columns.find((column) => column.department === from);
  if (!source) return columns;
  const moved = source.people.map((person) => ({ ...person, department: name }));
  const target = columns.find((column) => column.department === name);
  if (target) return columns.filter((column) => column !== source).map((column) => (column === target ? { ...column, people: [...column.people, ...moved] } : column));
  return columns.map((column) => (column === source ? { department: name, people: moved } : column));
}

/** 부서 삭제: 칸을 없애고 그 칸 사람은 '부서 미지정'으로 옮긴다(미지정 칸이 없으면 새로 만듦). */
export function removeColumn(columns, name) {
  const source = columns.find((column) => column.department === name);
  if (!source || name === UNASSIGNED) return columns;
  const rest = columns.filter((column) => column !== source);
  if (!source.people.length) return rest;
  const moved = source.people.map((person) => ({ ...person, department: null }));
  const none = rest.find((column) => column.department === UNASSIGNED);
  return none ? rest.map((column) => (column === none ? { ...column, people: [...column.people, ...moved] } : column)) : [...rest, { department: UNASSIGNED, people: moved }];
}

/** 저장할 변경분. 부서나 순서가 달라진 칸은 칸 전체를 번호(0,1,2…)로 다시 매겨 담는다
 *  (일부만 저장하면 순서값이 비어 있는 사람이 뒤로 밀려 새로고침 뒤 순서가 달라진다). p2_reorder_people 입력 형식. */
export function movesBetween(before, after) {
  const was = new Map(before.flatMap((column) => column.people.map((person, index) => [person.employee_id, [column.department, index]])));
  return after.flatMap((column) => {
    const changed = column.people.some((person, index) => {
      const [department, position] = was.get(person.employee_id) ?? [];
      return department !== column.department || position !== index;
    });
    return changed ? column.people.map((person, index) => ({ employee_id: person.employee_id, department: column.department === UNASSIGNED ? null : column.department, sort_order: index })) : [];
  });
}

/** 주민번호 가림 표시. 실제 값은 서버가 Owner에게만 RPC로 돌려준다. */
export const MASKED_RRN = '******-*******';

/** 프로필에 보여 줄 항목 정의. 값이 있을 때만 화면에 나온다. 출입번호는 별도 표(p2_access_cards)에서 따로 보여 준다. */
export const PROFILE_FIELDS = [
  ['소속·신분', [['person_key', '사번'], ['department', '부서'], ['position', '직위'], ['work_type', '근무형태'], ['employment_status', '재직상태'],
    ['hired_on', '입사일'], ['left_on', '퇴사일'], ['employment_period', '근속']]],
  ['연락처', [['email', '회사 이메일'], ['phone', '전화번호'], ['personal_email', '개인 이메일(관리자 전용)']]],
  ['학력', [['education_school', '학교'], ['education_major', '전공'], ['education_degree', '학위'], ['education_graduated', '졸업']]],
  ['인적사항(관리자 전용)', [['birth_date', '생년월일'], ['gender', '성별'], ['address', '주소'], ['hr_note', '인사 메모']]],
];

/** 항목 정의와 실제 값으로 화면용 [{title, items:[{key,label,value}]}] 를 만든다. 빈 값 묶음은 뺀다. */
/** 입사일부터 오늘(퇴사자는 퇴사일)까지 'N년 M개월'. 날짜가 없으면 null. */
export function tenureText(hiredOn, leftOn, today = new Date()) {
  const parse = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v ?? '')) ? String(v).slice(0, 10).split('-').map(Number) : null);
  const a = parse(hiredOn); if (!a) return null;
  const b = parse(leftOn) ?? [today.getFullYear(), today.getMonth() + 1, today.getDate()];
  const months = (b[0] - a[0]) * 12 + (b[1] - a[1]) - (b[2] < a[2] ? 1 : 0);
  if (months < 0) return null;
  const y = Math.floor(months / 12), m = months % 12;
  return y ? `${y}년 ${m}개월` : `${m}개월`;
}

export function profileSections(person, fixed = ['hired_on']) {
  const tenure = tenureText(person?.hired_on, person?.left_on);
  return PROFILE_FIELDS.map(([title, fields]) => ({
    title,
    items: fields.map(([key, label]) => ({ key, label, value: key === 'employment_period' && tenure ? tenure : person?.[key] })).filter(({ key, value }) => value != null && value !== '' || fixed.includes(key) && title === '소속·신분'),
  })).filter((section) => section.items.length);
}

/** 본인이 직접 고칠 수 있는 항목(서버 RPC 허용 목록과 같다). */
export const SELF_FIELDS = ['phone', 'education_school', 'education_major', 'education_degree', 'education_graduated'];

/** 입력 검증: 허용된 문자열 항목만, 길이 제한 안에서. 반환 { patch, error } */
export function cleanPatch(input, allowed, limits = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: '입력을 확인해 주세요.' };
  const patch = {};
  for (const key of allowed) {
    if (!(key in input)) continue;
    const value = input[key];
    if (value != null && typeof value !== 'string') return { error: '입력 형식을 확인해 주세요.' };
    const text = value?.trim() || null;
    if (text && text.length > (limits[key] ?? 100)) return { error: '입력이 너무 깁니다.' };
    patch[key] = text;
  }
  return Object.keys(patch).length ? { patch } : { error: '바꿀 내용이 없습니다.' };
}

/** 경력·자격 기록 한 줄 검증. */
export function cleanCareer(input) {
  if (!input || !CAREER_KINDS.includes(input.kind)) return { error: '구분을 확인해 주세요.' };
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  if (!title || title.length > 200) return { error: '제목을 1~200자로 입력해 주세요.' };
  const row = { kind: input.kind, title };
  for (const [key, max] of [['organization', 160], ['period_text', 80], ['note', 500]]) {
    const value = input[key];
    if (value != null && typeof value !== 'string') return { error: '입력 형식을 확인해 주세요.' };
    if (value?.trim().length > max) return { error: '입력이 너무 깁니다.' };
    row[key] = value?.trim() || null;
  }
  return { row };
}

/** '2024-03-01' → '2024.03.01'. 날짜가 아니면 그대로. */
export const showDate = (value) => (/^\d{4}-\d{2}-\d{2}/.test(value ?? '') ? value.slice(0, 10).replaceAll('-', '.') : value);

/** 프로필·목록 주소에 쓰는 키: 사번(person_key)이 있으면 사번, 없으면 관리번호. */
export const personHref = (person) => `/people/${encodeURIComponent(person.person_key ?? person.employee_id)}`;
