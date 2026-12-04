// 출입번호(출입카드) 입력 검증. 번호는 4자리 숫자, 한 사람이 여러 장을 가질 수 있다. 테스트: tests/portal/people-logic.test.mjs
export function cleanCard(input) {
  if (!input || typeof input !== 'object') return { error: '입력을 확인해 주세요.' };
  const text = (value, max) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max + 1) : null);
  const row = {
    access_no: typeof input.access_no === 'string' ? input.access_no.trim() : '',
    holder_name: text(input.holder_name, 60),
    title: text(input.title, 60),
    department: text(input.department, 120),
    note: text(input.note, 300),
    employee_id: text(input.employee_id, 100),
    registered: input.registered === true || input.registered === 'true',
  };
  if (!/^\d{4}$/.test(row.access_no)) return { error: '출입번호는 숫자 4자리입니다.' };
  if (!row.holder_name) return { error: '사용자 이름을 입력해 주세요.' };
  if ((row.holder_name.length > 60) || (row.title?.length > 60) || (row.department?.length > 120) || (row.note?.length > 300) || (row.employee_id?.length > 100)) return { error: '입력이 너무 깁니다.' };
  return { row };
}
