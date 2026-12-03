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

function itemsOf(json) {
  const body = json?.response?.body;
  const code = json?.response?.header?.resultCode;
  if (code && !['00', '0', '000'].includes(String(code))) throw new Error(`나라장터 응답 오류(${code}): ${json.response.header.resultMsg ?? ''}`);
  let items = body?.items;
  if (items?.item) items = items.item;
  if (!Array.isArray(items)) items = items ? [items] : [];
  return { items: items.map((i) => i.item ?? i), total: Number(body?.totalCount ?? items.length) };
}

export async function fetchPage(op, params, { key, fetchImpl = fetch, bases = G2B_BASES } = {}) {
  let lastError;
  for (const base of bases) {
    try {
      const response = await fetchImpl(buildUrl(base, op, params, key), { signal: AbortSignal.timeout(20000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return itemsOf(await response.json());
    } catch (error) { lastError = error; }
  }
  throw lastError ?? new Error('나라장터에 연결하지 못했습니다.');
}

/** 최근 lookbackDays 일의 공고를 모아 키워드로 거른다. 반환: { rows, fetched, matched, errors } */
export async function collectBids({ key, keywords, excludes, lookbackDays = 2, now = new Date(), fetchImpl = fetch, maxPages = 10, pageSize = 300 }) {
  const end = now, begin = new Date(now.getTime() - lookbackDays * 86400_000);
  const rows = new Map(); let fetched = 0; const errors = [];
  for (const { label, op } of G2B_OPERATIONS) {
    try {
      for (let page = 1; page <= maxPages; page++) {
        const { items, total } = await fetchPage(op, { pageNo: page, numOfRows: pageSize, inqryDiv: 1, inqryBgnDt: g2bDateParam(begin), inqryEndDt: g2bDateParam(end) }, { key, fetchImpl });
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
