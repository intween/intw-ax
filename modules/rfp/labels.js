/**
 * 서식 칸 라벨 사전(ROUND 7). 제안요청서마다 같은 칸을 다르게 부르므로 동의어를 한곳에 모은다.
 * 비교는 공백·괄호·가운뎃점·구두점을 무시한다('성 명' = '성명', '발주처(용역기관)' = '발주처용역기관').
 */
export const normalizeLabel = value => String(value ?? '').toLowerCase().replace(/[\s()（）\[\]［］:：.．,，·ㆍ•∙\-_/※*]/g, '');

/** 표 열 머리글·카드식 라벨: 인력(staff)·실적(performance) 표의 칸 이름 → 필드. */
export const ALIASES = {
  staff: {
    _index: ['연번', '번호', '순번', 'no'],
    assignment: ['구분', '전담여부', '전담구분', '참여구분'],
    division: ['부문', '분야', '참여부문', '담당부문', '소속부문', '분야별'],
    company: ['업체명', '회사명', '소속기관', '소속회사', '소속사', '업체', '기관명', '참여업체'],
    companyPosition: ['소속직위', '소속및직위', '소속직급', '소속직책'],
    name: ['성명', '이름', '참여자명', '인력명', '참여인력', '성함'],
    department: ['소속', '부서', '소속부서', '근무처', '근무부서'],
    position: ['직위', '직급', '직책'],
    employmentType: ['고용형태', '근무형태', '상근여부'],
    education: ['최종학력', '학력', '학력사항', '최종학력졸업연월'],
    educationMajorDegree: ['최종학력전공학위', '전공학위', '전공및학위', '학위전공'],
    educationSchool: ['출신학교', '학교', '최종학교'],
    educationMajor: ['전공', '학과', '전공분야'],
    educationDegree: ['학위'],
    educationGraduationYear: ['졸업연도', '졸업년도'],
    careerYears: ['경력', '경력기간', '총경력', '실무경력', '경력년수', '경력연수', '근무경력', '해당분야근무경력', '해당분야경력', '경력사항', '총근무경력', '총경력기간', '관련분야경력'],
    employmentTenure: ['근속기간', '재직기간', '근속연수'],
    joinDate: ['입사일', '입사년월일', '입사일자'],
    role: ['담당업무', '역할', '참여분야', '담당분야', '수행업무', '업무', '본사업참여임무', '참여임무', '참여업무', '투입분야', '투입업무', '담당역할'],
    mainWork: ['주요수행실적', '주요용역수행실적', '주요경력', '주요실적'],
    capability: ['주요업무수행능력', '업무수행능력'],
    age: ['연령', '나이', '만나이'],
    certificates: ['자격증', '자격사항', '보유자격', '자격증취득연월', '보유기술자격'],
    rate: ['참여율', '투입률', '투입율', '참여비율', '투입비율', 'm/m', 'mm', '투입mm', '참여mm'],
    remark: ['비고'],
  },
  performance: {
    _index: ['연번', '번호', '순번', 'no'],
    taskName: ['과업명', '사업명', '용역명', '계약건명', '실적명', '사업내용', '용역과업명', '프로젝트명', '프로젝트', '사업과업명', '과제명'],
    client: ['발주처', '발주기관', '수요기관', '계약기관', '발주자', '주관기관', '계약상대자', '발주처명', '수요처'],
    amount: ['계약금액', '계약액', '사업비', '용역비', '금액', '수행금액', '용역금액', '계약금'],
    period: ['계약기간', '수행기간', '용역기간', '사업기간', '이행기간', '참여기간', '투입기간', '수행기간완료일자'],
    startDate: ['착수일', '시작일', '계약일자', '계약일'],
    endDate: ['완료일', '종료일', '준공일', '완료일자'],
    description: ['용역개요', '사업개요', '주요내용', '과업개요', '수행내용'],
    clientType: ['구분', '발주처구분', '발주기관구분', '계약구분', '수요처구분', '발주유형'],
    remark: ['비고'],
    year: ['수행연도', '사업연도', '연도'],
    share: ['지분율', '참여지분', '분담비율'],
    field: ['분야', '사업분야'],
    evidenceVerified: ['증빙확인', '증빙여부'],
    status: ['완료여부', '이행여부', '수행상태'],
    nature: ['용역성격', '사업성격', '용역구분', '과업성격'],
  },
};

/**
 * 업체·사업 단위 라벨(카드식 서식: 일반현황·현황조사서·실적증명서 신청인란·위임장). 값은 회사 정보(company)·선택 인력 수·문서에서 읽은 사업명/기간.
 * 데이터가 없는 항목(법인등록번호·사업자번호·설립일·주소·전화·재무)은 채우지 않고 '확인할 것'에 올린다.
 */
export const COMPANY_LABELS = {
  companyName: ['업체명', '업체명상호', '업체명영문', '상호', '상호명', '회사명', '법인명', '기관명', '신청인', '참여업체명', '제안업체명'],
  ceo: ['대표자', '대표자명', '대표이사', '대표자성명', '대표'],
  headcount: ['직원수', '종업원수', '인력현황', '임직원수', '현원'],
  projectName: ['사업명', '용역명', '입찰건명', '용역건명', '공고명', '과업명', '프로젝트명'],
  projectPeriod: ['사업기간', '용역기간', '수행기간', '계약기간', '사업수행기간', '과업기간'],
  // 아래는 데이터가 없어 비워 두고 알리는 항목
  founded: ['회사설립일자', '설립일자', '설립연월일', '설립년월일', '설립일', '설립년도', '창립일'],
  corpNo: ['법인등록번호', '법인번호'],
  bizNo: ['사업자등록번호', '사업자번호', '사업자등록'],
  address: ['주소', '소재지', '영업소재지', '본점소재지', '사업장소재지'],
  phone: ['전화번호', '전화', 'tel'],
  fax: ['fax', 'fax번호', '팩스', '팩스번호'],
  homepage: ['홈페이지', '홈페이지주소', '웹사이트'],
  email: ['email', '이메일', 'e-mail'],
  bizField: ['사업분야', '업종', '업태'],
  capital: ['자본금'],
  history: ['주요연혁', '연혁'],
};
export const COMPANY_LABEL_TEXT = {
  founded: '회사 설립일', corpNo: '법인등록번호', bizNo: '사업자등록번호', address: '주소', phone: '전화번호', fax: 'FAX 번호', homepage: '홈페이지 주소', email: 'E-mail', bizField: '사업분야', capital: '자본금', history: '주요연혁', ceo: '대표자', headcount: '인력현황', companyName: '업체명', projectName: '사업명', projectPeriod: '사업기간',
};
const companyMap = Object.fromEntries(Object.entries(COMPANY_LABELS).flatMap(([key, labels]) => labels.map(l => [normalizeLabel(l), key])));
/** 카드식 라벨 → 업체·사업 항목 키. 정확히 같을 때만 맞춘다(문장형 안내문이 라벨로 오인되지 않게 24자 이하). */
export function companyKeyOf(text) {
  const t = normalizeLabel(text);
  return t && t.length <= 24 ? companyMap[t] || null : null;
}

/** 표 머리글 단어 점수로 표 종류를 추정한다(ROUND 7 표 분류기): 머리글 칸 중 인력·실적 라벨에 맞는 개수. */
const normAliases = kind => new Set(Object.values(ALIASES[kind]).flat().map(normalizeLabel).filter(l => l.length >= 2));
const STAFF_WORDS = normAliases('staff'), PERF_WORDS = normAliases('performance');
const STAFF_ONLY = new Set(['성명', '이름', '연령', '나이', '직위', '직책', '직급', '최종학력', '학력', '자격증', '참여율', '투입률', '해당분야근무경력', '경력', '근무경력', '담당업무', '소속']);
const PERF_ONLY = new Set(['사업명', '용역명', '과업명', '프로젝트명', '발주처', '발주기관', '수요기관', '계약금액', '계약기간', '수행기간', '사업기간', '용역금액', '사업개요', '용역개요', '완료일자']);
export function headerScores(texts) {
  let staff = 0, perf = 0;
  for (const raw of texts) {
    const t = normalizeLabel(raw); if (!t || t.length > 24) continue;
    const hit = set => set.has(t) || [...set].some(w => w.length >= 3 && t.startsWith(w));
    if (STAFF_ONLY.has(t) || (hit(STAFF_WORDS) && !PERF_WORDS.has(t))) staff++;
    if (PERF_ONLY.has(t) || (hit(PERF_WORDS) && !STAFF_WORDS.has(t))) perf++;
  }
  return { staff, perf };
}
