export const rowLimit = 1500;
export const emailPattern = /^[^@\s]+@[^@\s]+\.[^@\s]+$/u;
export const internalPattern = /^[^@\s]+@intw\.co\.kr$/u;
const field = (key, label, max, options) => ({ key, label, max, ...options });

export const models = {
  people: {
    table: 'p2_people',
    label: '통합명부',
    fields: [
      field('employee_id', '관리번호', 100, { required: true, aliases: ['사번', '인력번호'] }),
      field('email', '이메일 주소', 254, { email: emailPattern, aliases: ['이메일', '회사 이메일', '사내 이메일', '메일', 'E-mail', '전자우편'] }),
      field('name', '성명', 120, { required: true, aliases: ['이름', '한글성명', '인력명'] }),
      field('department', '부서', 120, { aliases: ['소속', '소속부서', '팀'] }),
      field('position', '직위', 120, { aliases: ['직급', '직책'] }),
      field('work_type', '근무형태', 3, { required: true, values: ['상근', '비상근'], aliases: ['상근여부', '상근구분', '근무구분', '고용형태'] }),
      field('employment_status', '재직상태', 2, { required: true, values: ['재직', '퇴사'], aliases: ['재직구분', '재직여부', '상태'] }),
      field('hired_on', '입사일', 10, { date: true, aliases: ['인트윈 입사일', '입사일자', '채용일'] }),
      field('left_on', '퇴사일', 10, { date: true, aliases: ['퇴사일자'] }),
      field('employment_period', '재직기간', 120, { aliases: ['근속기간'] }),
    ],
  },
  performance: {
    table: 'p2_performance',
    label: '실적',
    fields: [
      field('record_key', '실적 ID', 180, { aliases: ['실적번호', '실적ID', '관리번호', '순번'] }),
      field('title', '사업명', 300, { headerRequired: true, aliases: ['용역명', '과제명', '프로젝트명', '계약명', '사업(용역)명', '실적명', '과업명'] }),
      field('client', '발주처', 160, { aliases: ['발주기관', '수요기관', '고객사', '기관명'] }),
      field('issuer', '발급기관', 160),
      field('evidence_status', '실적증명 발급 상태', 120, { aliases: ['발급상태', '증명서발급상태'] }),
      field('department', '사업부서', 120, { aliases: ['담당부서', '부서'] }),
      field('year', '연도', 4, { pattern: /^\d{4}$/u, aliases: ['사업연도', '년도'] }),
      field('amount', '금액', 160, { money: true, aliases: ['계약금액', '용역금액'] }),
      field('contract_on', '계약일자', 10, { date: true, aliases: ['계약일'] }),
      field('contract_date_note', '계약일자 메모', 120),
      field('contract_period', '계약기간', 160, { aliases: ['사업기간', '용역기간'] }),
      field('started_on', '시작일', 10, { date: true, aliases: ['착수일', '사업시작일'] }),
      field('ended_on', '종료일', 10, { date: true, aliases: ['완료일', '준공일', '사업종료일'] }),
      field('category', '분야', 120, { aliases: ['구분', '사업분야', '사업유형'] }),
      field('note', '비고', 1000, { aliases: ['사업내용', '요약', '용역 개요'] }),
      field('owner_email', '담당자 이메일', 254, { email: emailPattern, aliases: ['담당자메일', '담당 이메일'] }),
    ],
  },
};

export function modelFor(kind) {
  return Object.hasOwn(models, kind) ? models[kind] : null;
}

function normalizeDate(text) {
  const match = /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})\.?$/u.exec(text);
  if (!match || Number(match[1]) === 0) return null;
  const normalized = [match[1], match[2].padStart(2, '0'), match[3].padStart(2, '0')].join('-');
  const date = new Date(normalized);
  return Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== normalized ? null : normalized;
}

export function validateRecord(kind, input) {
  const dateUnknown = kind === 'performance' && typeof input?.contract_on === 'string' && input.contract_on.trim() === '확인 불가';
  const row = {};
  const issues = [];
  for (const spec of modelFor(kind).fields) {
    let raw = input?.[spec.key];
    if (dateUnknown && spec.key === 'contract_on') raw = null;
    if (dateUnknown && spec.key === 'contract_date_note' && !raw) raw = '확인 불가';
    if (raw != null && typeof raw !== 'string') {
      issues.push(`${spec.label}의 셀 형식을 확인해 주세요.`);
      continue;
    }
    const text = raw?.trim() || null;
    const value = spec.money && /^-?\d{1,3}(,\d{3})+(\.\d{1,2})?$/u.test(text ?? '') ? text.replaceAll(',', '') : text;
    if (!value && spec.required) {
      issues.push(`${spec.label}을(를) 입력해 주세요.`);
    } else if (value && spec.date && !normalizeDate(value)) {
      issues.push(`${spec.label}에 올바른 날짜를 입력해 주세요.`);
    } else if (value && !spec.date && (value.length > spec.max || (spec.email && !spec.email.test(value.toLowerCase())) || (spec.values && !spec.values.includes(value)) || (spec.pattern && !spec.pattern.test(value)))) {
      issues.push(`${spec.label}의 형식 또는 길이를 확인해 주세요.`);
    }
    row[spec.key] = spec.date && value ? normalizeDate(value) : spec.email ? value?.toLowerCase() ?? null : value;
  }
  if (kind === 'performance' && !row.title && (!row.record_key || ![row.note, row.client, row.issuer, row.contract_on, row.contract_period].some(Boolean))) {
    issues.push('사업명을 입력하거나 기존 실적 번호와 근거 정보를 제공해 주세요.');
  }
  if (row.started_on && row.ended_on && row.started_on > row.ended_on) issues.push('종료일은 시작일 이후여야 합니다.');
  if (row.hired_on && row.left_on && row.hired_on > row.left_on) issues.push('퇴사일은 입사일 이후여야 합니다.');
  return { row, issues };
}
