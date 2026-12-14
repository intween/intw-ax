// 나라장터(조달청) 입찰공고 수집 — Bid.gs 이식. 인증키는 서버 환경변수 G2B_SERVICE_KEY 로만 받는다.
export const G2B_BASES = [
  'https://apis.data.go.kr/1230000/ad/BidPublicInfoService',
  'https://apis.data.go.kr/1230000/BidPublicInfoService',
];
export const G2B_OPERATIONS = [
  { label: '용역', op: 'getBidPblancListInfoServc' },
  { label: '물품', op: 'getBidPblancListInfoThng' },
  { label: '공사', op: 'getBidPblancListInfoCnstwk' },
];
export const DEFAULT_KEYWORDS = ['행사', '축제', '박람회', '전시', '컨퍼런스', '콘퍼런스', '포럼', '세미나', '워크숍', '국제회의', '페스티벌', 'MICE', '마이스',
  '운영대행', '기획운영', '홍보', '마케팅', '캠페인', '브랜딩', '콘텐츠', '창업', '스타트업', '액셀러레이팅', '보육', '기업지원', '교육과정', '교육운영',
  '연수', '아카데미', '상권', '골목', '지역활성화'];
export const DEFAULT_EXCLUDES = ['청소', '경비', '급식', '시설관리', '차량임차', '방역', '소독', '건설', '토목', '전기공사', '통신공사', '설계용역', '감리',
  '방제', '수종전환', '산림', '제초', '폐기물', '유지보수', '정화조'];

export const g2bConfigured = (env = process.env) => Boolean(String(env.G2B_SERVICE_KEY || '').trim());
export const splitCsv = (text) => String(text ?? '').split(/[,\n]/).map((w) => w.trim()).filter(Boolean);

/** 공백은 그대로 두고 대소문자만 맞춘다(‘구축 제안서’의 ‘축제’ 오탐 방지). */
export function matchKeywords(name, keywords) {
  const lower = String(name ?? '').toLowerCase();
  return keywords.filter((word) => lower.includes(word.toLowerCase()));
}

export function encodeServiceKey(key) {
  const trimmed = String(key).trim();
  return trimmed.includes('%') ? trimmed : encodeURIComponent(trimmed);
}

const pad = (n) => String(n).padStart(2, '0');
export function g2bDateParam(date) {
  const k = new Date(date.getTime() + 9 * 3600_000);
  return `${k.getUTCFullYear()}${pad(k.getUTCMonth() + 1)}${pad(k.getUTCDate())}${pad(k.getUTCHours())}${pad(k.getUTCMinutes())}`;
}

/** 'yyyy-MM-dd HH:mm(:ss)' 또는 'yyyyMMddHHmm' (KST) → ISO. 읽지 못하면 null. */
export function parseG2bDate(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  let m = text.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?/);
  if (!m) m = text.match(/^(\d{4})(\d{2})(\d{2})(\d{2})?(\d{2})?$/);
  if (!m) return null;
  const [y, mo, d, h = 0, mi = 0] = m.slice(1).map(Number);
  const local = new Date(Date.UTC(y, mo - 1, d, h, mi));
  if (Number.isNaN(local.getTime()) || local.getUTCMonth() !== mo - 1 || local.getUTCDate() !== d || h > 23 || mi > 59) return null;
  return new Date(local.getTime() - 9 * 3600_000).toISOString();
}

const pick = (item, names) => { for (const n of names) if (item?.[n] != null && String(item[n]).trim() !== '') return String(item[n]).trim(); return ''; };
const toNumber = (v) => { const n = Number(String(v ?? '').replace(/[^0-9.-]/g, '')); return Number.isFinite(n) && String(v ?? '').trim() ? Math.round(n) : null; };
const safeUrl = (u) => (/^https?:\/\//.test(u) ? u.slice(0, 600) : null);

export function extractSpecDocs(item, max = 10) {
  const docs = [];
  for (let i = 1; i <= max; i++) {
    const url = safeUrl(pick(item, [`ntceSpecDocUrl${i}`]));
    if (url) docs.push({ name: (pick(item, [`ntceSpecFileNm${i}`]) || `첨부${i}`).slice(0, 200), url });
  }
  return docs;
}

export function normalizeBid(item, kind, keywords = []) {
  const no = pick(item, ['bidNtceNo']);
  const name = pick(item, ['bidNtceNm']);
  if (!no || !name) return null;
  return {
    bid_no: no.slice(0, 40), bid_ord: (pick(item, ['bidNtceOrd']) || '000').slice(0, 10), kind,
    name: name.slice(0, 400), notice_org: pick(item, ['ntceInsttNm']).slice(0, 200) || null,
    demand_org: pick(item, ['dminsttNm']).slice(0, 200) || null,
    method: pick(item, ['cntrctCnclsMthdNm']).slice(0, 100) || null, bid_method: pick(item, ['bidMethdNm']).slice(0, 100) || null,
    noticed_at: parseG2bDate(pick(item, ['bidNtceDt'])), closes_at: parseG2bDate(pick(item, ['bidClseDt'])),
    opens_at: parseG2bDate(pick(item, ['opengDt'])),
    budget: toNumber(pick(item, ['asignBdgtAmt'])), estimate: toNumber(pick(item, ['presmptPrce'])),
    keywords: keywords.join(', ').slice(0, 400) || null, url: safeUrl(pick(item, ['bidNtceDtlUrl', 'bidNtceUrl'])),
    attachments: extractSpecDocs(item),
  };
}

export function buildUrl(base, op, params, key) {
  const query = Object.entries({ ...params, type: 'json' }).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  return `${base}/${op}?serviceKey=${encodeServiceKey(key)}&${query}`;
}

// 공공데이터포털이 돌려주는 대표 오류를 사람이 읽을 수 있는 말로 바꾼다.
const G2B_ERROR_HINTS = [
  [/SERVICE_KEY_IS_NOT_REGISTERED|NOT_REGISTERED|등록되지\s*않은/i, '인증키가 등록되지 않았습니다. 발급 직후라면 1~2시간 뒤 다시 수집하고, 공공데이터포털에서 이 서비스 활용 승인 상태를 확인해 주세요.'],
  [/SERVICE_ACCESS_DENIED|ACCESS_DENIED|접근\s*거부/i, '이 인증키로는 나라장터 입찰공고 서비스를 쓸 수 없습니다. 공공데이터포털에서 활용 신청·승인 상태를 확인해 주세요.'],
  [/LIMITED_NUMBER_OF_SERVICE_REQUESTS|EXCEEDS|트래픽/i, '오늘 호출 한도를 넘었습니다. 내일 다시 수집하거나 공공데이터포털에서 트래픽 증가를 신청해 주세요.'],
  [/DEADLINE_HAS_EXPIRED|기간\s*만료/i, '인증키 활용 기간이 끝났습니다. 공공데이터포털에서 연장 신청해 주세요.'],
  [/NO_OPENAPI_SERVICE|서비스가\s*없거나\s*폐기/i, '나라장터 서비스 주소가 바뀌었거나 폐기되었습니다. 관리자에게 알려 주세요.'],
  [/INVALID_REQUEST_PARAMETER|입력\s*범위|범위값\s*초과/i, '조회 기간이나 조건이 나라장터 허용 범위를 넘었습니다.'],
  [/Unauthorized|401/i, '인증키가 맞지 않습니다. G2B_SERVICE_KEY 값(일반 인증키 Decoding)을 확인해 주세요.'],
];
export function describeG2bError(text) {
  const raw = String(text ?? '');
  for (const [pattern, message] of G2B_ERROR_HINTS) if (pattern.test(raw)) return message;
  const reason = raw.match(/<returnAuthMsg>([^<]*)<\/returnAuthMsg>/)?.[1] || raw.match(/<resultMsg>([^<]*)<\/resultMsg>/)?.[1];
  return `나라장터 응답 오류: ${(reason || raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, 160) || '알 수 없는 응답'}`;
}

/** 응답 본문(JSON 또는 XML 오류)을 읽어 { items, total } 로 바꾼다. 오류면 이유를 담아 throw. */
export function parseG2bResponse(text) {
  const trimmed = String(text ?? '').trim();
  let json;
  try { json = JSON.parse(trimmed); } catch { throw new Error(describeG2bError(trimmed)); }
  return itemsOf(json);
}

function itemsOf(json) {
  const header = json?.response?.header ?? json?.header ?? json?.['nkoneps.com.response.ResponseError']?.header;
  const body = json?.response?.body ?? json?.body;
  const code = header?.resultCode;
  // 03 = 자료 없음(NODATA): 오류가 아니라 0건.
  if (code && String(code) === '03') return { items: [], total: 0 };
  if (code && !['00', '0', '000'].includes(String(code))) throw new Error(describeG2bError(`${header.resultMsg ?? ''} (${code})`));
  if (!body) throw new Error(describeG2bError(JSON.stringify(json).slice(0, 300)));
  let items = body?.items;
  if (items?.item) items = items.item;
  if (!Array.isArray(items)) items = items ? [items] : [];
  return { items: items.map((i) => i.item ?? i), total: Number(body?.totalCount ?? items.length) };
}

export async function fetchPage(op, params, { key, fetchImpl = fetch, bases = G2B_BASES } = {}) {
  let lastError, firstError;
  for (const base of bases) {
    try {
      const response = await fetchImpl(buildUrl(base, op, params, key), { signal: AbortSignal.timeout(20000) });
      const text = typeof response.text === 'function' ? await response.text() : JSON.stringify(await response.json());
      if (!response.ok) throw new Error(describeG2bError(`${text} ${response.status === 401 ? 'Unauthorized' : `HTTP ${response.status}`}`));
      return parseG2bResponse(text);
    } catch (error) { firstError ??= error; lastError = error; }
  }
  // 첫 주소가 현재 서비스, 나머지는 예전 주소(폐기 가능)라 첫 주소의 오류 이유가 더 정확하다.
  throw firstError ?? lastError ?? new Error('나라장터에 연결하지 못했습니다.');
}

/** 최근 lookbackDays 일의 공고를 모아 키워드로 거른다. 반환: { rows, fetched, matched, errors } */
/** [begin, end] 을 chunkDays 일씩 나눈다(나라장터는 긴 조회 기간을 거부한다). 최근 구간부터. */
export function splitWindows(begin, end, chunkDays = 2) {
  const out = []; let hi = end.getTime(); const lo = begin.getTime();
  while (hi > lo) { const from = Math.max(lo, hi - chunkDays * 86400_000); out.push([new Date(from), new Date(hi)]); hi = from - 60_000; }
  return out;
}

export async function collectBids({ key, keywords, excludes, lookbackDays = 2, now = new Date(), fetchImpl = fetch, maxPages = 10, pageSize = 300, chunkDays = 2 }) {
  const end = now, begin = new Date(now.getTime() - lookbackDays * 86400_000);
  const windows = splitWindows(begin, end, chunkDays);
  const rows = new Map(); let fetched = 0; const errors = [];
  // 용역·물품·공사는 서로 독립이라 함께 조회한다(함수 시간 제한 안에 끝내기 위해).
  await Promise.all(G2B_OPERATIONS.map(async ({ label, op }) => {
    try {
      for (const [from, to] of windows) for (let page = 1; page <= maxPages; page++) {
        const { items, total } = await fetchPage(op, { pageNo: page, numOfRows: pageSize, inqryDiv: 1, inqryBgnDt: g2bDateParam(from), inqryEndDt: g2bDateParam(to) }, { key, fetchImpl });
        fetched += items.length;
        for (const item of items) {
          const name = pick(item, ['bidNtceNm']);
          const hits = matchKeywords(name, keywords);
          if (!hits.length || matchKeywords(name, excludes).length) continue;
          const row = normalizeBid(item, label, hits);
          if (row) rows.set(`${row.bid_no}/${row.bid_ord}`, row);
        }
        if (page * pageSize >= total || !items.length) break;
      }
    } catch (error) { errors.push(`${label}: ${error.message}`); }
  }));
  // 용역·물품·공사 모두 최근 며칠 공고가 0건인 일은 사실상 없다 → 키·서비스 상태를 의심하라고 알린다.
  if (fetched === 0 && errors.length === 0) {
    errors.push('나라장터에서 받아온 공고가 0건입니다. 인증키를 새로 발급했다면 1~2시간 뒤 다시 수집하고, 계속 0건이면 공공데이터포털에서 활용 승인 상태를 확인해 주세요.');
  }
  return { rows: [...rows.values()], fetched, matched: rows.size, errors };
}

export function bidStatus(closesAt, now = new Date()) {
  if (!closesAt) return 'unknown';
  const ms = new Date(closesAt).getTime() - now.getTime();
  if (Number.isNaN(ms)) return 'unknown';
  if (ms < 0) return 'closed';
  return ms < 3 * 86400_000 ? 'urgent' : 'open';
}
export const BID_STATUS_LABEL = { open: '진행 중', urgent: '마감 임박', closed: '마감', unknown: '마감일 미정' };
