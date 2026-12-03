// 업무 화면(입찰공고·입찰서류·휴가·법인카드·홈·제안서 구성)용 서버 로직. 라우트는 인증만 하고 여기로 넘긴다.
import { bidStatus, collectBids, DEFAULT_EXCLUDES, DEFAULT_KEYWORDS, g2bConfigured, splitCsv } from '../g2b.mjs';
import { computeLeave, annualStatus, lastDateIn } from '../leave.mjs';
import { readReceipt, receiptOcrConfigured, validateExpense, ACCOUNTS } from '../expense.mjs';
import { extractQualifications } from '../qualification.mjs';
import { buildOutline, buildPptx, extractSpec, THEMES } from '../proposal.mjs';
import { daysUntil, docStatus, parseDate } from '../../modules/rfp/documents.js';
import { logActivity } from '../activity.mjs';

export class WorkError extends Error { constructor(message, status = 400) { super(message); this.status = status; } }
const PAGE = 30;
const like = (q) => `%${String(q).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
const text = (v, max) => String(v ?? '').trim().slice(0, max);
const isDate = (v) => v === '' || v == null || (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(new Date(`${v}T00:00:00Z`).getTime()));
const must = ({ data, error }, message = '자료를 불러오지 못했습니다.') => { if (error) throw new WorkError(message, 503); return data; };
const needManage = (ctx) => { if (!ctx.manage) throw new WorkError('이 작업을 수행할 권한이 없습니다.', 403); };
const safeUrl = (v) => { const u = text(v, 600); if (u && !/^https?:\/\//.test(u)) throw new WorkError('링크는 http(s) 주소만 입력할 수 있습니다.'); return u || null; };

// ── 홈 ──────────────────────────────────────────────
async function dashboard(ctx) { return must(await ctx.db.rpc('p2_dashboard')); }

async function charts(ctx, { from, to } = {}) {
  const year = (v) => (/^\d{4}$/.test(v ?? '') ? v : null);
  const data = must(await ctx.db.rpc('p2_charts', { p_from: year(from), p_to: year(to) }));
  if (!ctx.manage) for (const key of Object.keys(data)) if (key.startsWith('people_')) data[key] = [];
  return data;
}

async function checks(ctx) {
  const data = must(await ctx.db.rpc('p2_data_check'));
  if (!ctx.manage) data.people = [];
  return data;
}

async function search(ctx, { q = '' }) {
  const term = q.trim();
  if (term.length < 2 || term.length > 60) return { groups: [] };
  const [perf, people, bids, docs] = await Promise.all([
    ctx.db.from('p2_performance').select('record_key,title,client,year').ilike('title', like(term)).limit(5),
    ctx.db.from('p2_people').select('employee_id,name,department,position').eq('employment_status', '재직').ilike('name', like(term)).limit(5),
    ctx.db.from('p2_bids').select('bid_no,bid_ord,name,demand_org').ilike('name', like(term)).order('closes_at', { ascending: false, nullsFirst: false }).limit(5),
    ctx.db.from('p2_bid_documents').select('id,name,org').ilike('name', like(term)).limit(5),
  ]);
  const groups = [
    ['실적', perf, (r) => ({ key: r.record_key, title: r.title, sub: [r.client, r.year].filter(Boolean).join(' · '), href: `/?view=performance&q=${encodeURIComponent(term)}` })],
    ['인력', people, (r) => ({ key: r.employee_id, title: r.name, sub: [r.department, r.position].filter(Boolean).join(' · '), href: `/?view=people&q=${encodeURIComponent(term)}` })],
    ['입찰공고', bids, (r) => ({ key: r.bid_no + r.bid_ord, title: r.name, sub: r.demand_org ?? '', href: `/bids?no=${encodeURIComponent(r.bid_no)}&ord=${encodeURIComponent(r.bid_ord)}` })],
    ['입찰서류', docs, (r) => ({ key: r.id, title: r.name, sub: r.org ?? '', href: '/documents' })],
  ].map(([label, res, map]) => ({ label, rows: (res.data ?? []).map(map) })).filter((g) => g.rows.length);
  return { groups };
}

// ── 입찰공고 ─────────────────────────────────────────
const bidCols = 'bid_no,bid_ord,kind,name,notice_org,demand_org,method,bid_method,noticed_at,closes_at,opens_at,budget,estimate,keywords,url,attachments,collected_at';
const withStatus = (row) => ({ ...row, status: bidStatus(row.closes_at) });

async function bidsGet(ctx, query) {
  const settings = must(await ctx.db.from('p2_bid_settings').select('keywords,exclude_keywords,last_collected_at,last_result').maybeSingle());
  const base = { configured: g2bConfigured(), manage: ctx.manage,
    settings: { keywords: settings?.keywords || DEFAULT_KEYWORDS.join(', '), excludes: settings?.exclude_keywords || DEFAULT_EXCLUDES.join(', '),
      lastCollectedAt: settings?.last_collected_at ?? null, lastResult: settings?.last_result ?? null } };
  if (query.no) {
    const row = must(await ctx.db.from('p2_bids').select(bidCols).eq('bid_no', text(query.no, 40)).eq('bid_ord', text(query.ord || '000', 10)).maybeSingle());
    if (!row) throw new WorkError('공고를 찾을 수 없습니다.', 404);
    return { ...base, bid: withStatus(row) };
  }
  const page = Number(query.page || 0);
  if (!Number.isInteger(page) || page < 0 || page > 5000) throw new WorkError('페이지를 확인해 주세요.');
  const nowIso = new Date().toISOString(), soon = new Date(Date.now() + 3 * 86400_000).toISOString();
  const apply = (qb) => {
    if (query.q) qb = qb.ilike('name', like(text(query.q, 80)));
    if (['용역', '물품', '공사'].includes(query.kind)) qb = qb.eq('kind', query.kind);
    if (query.status === 'open') qb = qb.gte('closes_at', nowIso);
    if (query.status === 'urgent') qb = qb.gte('closes_at', nowIso).lt('closes_at', soon);
    if (query.status === 'closed') qb = qb.lt('closes_at', nowIso);
    return qb;
  };
  const sort = { close: ['closes_at', true], notice: ['noticed_at', false], budget: ['budget', false] }[query.sort] ?? ['closes_at', false];
  const [list, total, open, urgent] = await Promise.all([
    apply(ctx.db.from('p2_bids').select(bidCols)).order(sort[0], { ascending: sort[1], nullsFirst: false }).order('bid_no').range(page * PAGE, page * PAGE + PAGE),
    ctx.db.from('p2_bids').select('bid_no', { count: 'exact', head: true }),
    ctx.db.from('p2_bids').select('bid_no', { count: 'exact', head: true }).gte('closes_at', nowIso),
    ctx.db.from('p2_bids').select('bid_no', { count: 'exact', head: true }).gte('closes_at', nowIso).lt('closes_at', soon),
  ]);
  const rows = must(list);
  return { ...base, rows: rows.slice(0, PAGE).map(withStatus), more: rows.length > PAGE, stats: { total: total.count ?? 0, open: open.count ?? 0, urgent: urgent.count ?? 0 } };
}

async function bidsPost(ctx, body, deps) {
  if (body.action === 'qualify') return { qualifications: extractQualifications(text(body.text, 200000)) };
  needManage(ctx);
  if (body.action === 'settings') {
    const { error } = await ctx.db.from('p2_bid_settings').update({ keywords: splitCsv(body.keywords).join(', ').slice(0, 4000), exclude_keywords: splitCsv(body.excludes).join(', ').slice(0, 4000) }).eq('id', true);
    if (error) throw new WorkError('설정을 저장하지 못했습니다.', 503);
    return { saved: true };
  }
  if (body.action === 'add') {
    const no = text(body.no, 40), name = text(body.name, 400);
    if (!no || !name) throw new WorkError('공고번호와 공고명을 입력해 주세요.');
    const closes = body.closes_at ? new Date(body.closes_at) : null;
    if (closes && Number.isNaN(closes.getTime())) throw new WorkError('마감일시를 확인해 주세요.');
    const { error } = await ctx.db.from('p2_bids').upsert({ bid_no: no, bid_ord: text(body.ord, 10) || '000', kind: ['용역', '물품', '공사'].includes(body.kind) ? body.kind : '용역',
      name, demand_org: text(body.org, 200) || null, closes_at: closes?.toISOString() ?? null, url: safeUrl(body.url) });
    if (error) throw new WorkError('공고를 저장하지 못했습니다.', 409);
    return { saved: true };
  }
  if (body.action === 'collect') {
    const env = deps.env ?? process.env;
    if (!g2bConfigured(env)) throw new WorkError('나라장터 연결 설정이 필요합니다. 서버 환경변수 G2B_SERVICE_KEY를 설정해 주세요.', 412);
    const settings = must(await ctx.db.from('p2_bid_settings').select('keywords,exclude_keywords').maybeSingle());
    const keywords = splitCsv(settings?.keywords).length ? splitCsv(settings.keywords) : DEFAULT_KEYWORDS;
    const excludes = splitCsv(settings?.exclude_keywords).length ? splitCsv(settings.exclude_keywords) : DEFAULT_EXCLUDES;
    const days = Math.min(30, Math.max(1, Number(body.days) || 2));
    const result = await collectBids({ key: env.G2B_SERVICE_KEY, keywords, excludes, lookbackDays: days, fetchImpl: deps.fetchImpl });
    let saved = 0;
    for (let i = 0; i < result.rows.length; i += 200) {
      const { error } = await ctx.db.from('p2_bids').upsert(result.rows.slice(i, i + 200));
      if (error) throw new WorkError('수집한 공고를 저장하지 못했습니다.', 503);
      saved += Math.min(200, result.rows.length - i);
    }
    const summary = { fetched: result.fetched, matched: result.matched, saved, errors: result.errors };
    await ctx.db.from('p2_bid_settings').update({ last_collected_at: new Date().toISOString(), last_result: summary }).eq('id', true);
    return summary;
  }
  throw new WorkError('요청을 확인해 주세요.');
}

// ── 입찰서류 ─────────────────────────────────────────
async function documentsGet(ctx) {
  const rows = must(await ctx.db.from('p2_bid_documents').select('id,name,org,issued_on,expires_on,file_url,note').order('name').limit(500));
  const items = rows.map((r) => {
    const expiry = parseDate(r.expires_on), dday = expiry ? daysUntil(expiry) : null;
    return { id: r.id, name: r.name, org: r.org ?? '', issuedDate: r.issued_on ?? '', expiryDate: r.expires_on ?? '', dday, status: docStatus(dday),
      fileUrl: r.file_url ?? '', note: r.note ?? '', needsCheck: String(r.note ?? '').includes('확인필요') };
  }).sort((x, y) => (x.dday ?? 1e9) - (y.dday ?? 1e9));
  return { items, manage: ctx.manage, summary: { total: items.length, expired: items.filter((i) => i.status === 'expired').length, imminent: items.filter((i) => i.status === 'imminent').length } };
}
async function documentsPost(ctx, body) {
  needManage(ctx);
  if (body.action === 'delete') {
    const { error } = await ctx.db.from('p2_bid_documents').delete().eq('id', text(body.id, 40));
    if (error) throw new WorkError('삭제하지 못했습니다.', 409);
    return { saved: true };
  }
  const name = text(body.name, 200);
  if (!name) throw new WorkError('서류명을 입력해 주세요.');
  if (!isDate(body.issued_on) || !isDate(body.expires_on)) throw new WorkError('날짜는 YYYY-MM-DD 형식으로 입력해 주세요.');
  const row = { name, org: text(body.org, 120) || null, issued_on: body.issued_on || null, expires_on: body.expires_on || null, file_url: safeUrl(body.file_url), note: text(body.note, 500) || null, updated_at: new Date().toISOString() };
  const { error } = body.id ? await ctx.db.from('p2_bid_documents').update(row).eq('id', text(body.id, 40)) : await ctx.db.from('p2_bid_documents').insert(row);
  if (error) throw new WorkError('서류를 저장하지 못했습니다.', 409);
  return { saved: true };
}

// ── 휴가 ─────────────────────────────────────────────
async function leaveGet(ctx) {
  const [ledger, annual] = await Promise.all([
    ctx.db.from('p2_leave_ledger').select('id,person_name,department,kind,on_date,hours,reason,expires_on').order('on_date').limit(5000),
    ctx.db.from('p2_annual_leave').select('person_name,hired_on,period_label,deadline_on,total_days,remaining_days,note').order('deadline_on', { nullsFirst: false }).limit(500),
  ]);
  const rows = must(ledger);
  return { manage: ctx.manage, ...computeLeave(rows), recent: ctx.manage ? rows.slice(-30).reverse() : rows.slice(-30).reverse(),
    annual: must(annual).map((a) => ({ ...a, ...annualStatus(a.deadline_on) })) };
}
async function leavePost(ctx, body) {
  needManage(ctx);
  if (body.action === 'delete') {
    const { error } = await ctx.db.from('p2_leave_ledger').delete().eq('id', text(body.id, 40));
    if (error) throw new WorkError('삭제하지 못했습니다.', 409);
    return { saved: true };
  }
  if (body.action === 'annual') {
    const name = text(body.name, 120);
    if (!name) throw new WorkError('이름을 입력해 주세요.');
    const deadline = body.deadline_on || lastDateIn(body.period_label);
    if (!isDate(deadline) || !isDate(body.hired_on)) throw new WorkError('날짜를 확인해 주세요.');
    const num = (v) => (v === '' || v == null ? null : Math.max(0, Number(v)));
    if ([body.total_days, body.remaining_days].some((v) => Number.isNaN(num(v)))) throw new WorkError('일수를 확인해 주세요.');
    const { error } = await ctx.db.from('p2_annual_leave').upsert({ person_name: name, person_email: text(body.email, 254).toLowerCase() || null, hired_on: body.hired_on || null,
      period_label: text(body.period_label, 120) || null, deadline_on: deadline || null, total_days: num(body.total_days), remaining_days: num(body.remaining_days),
      note: text(body.note, 300) || null, updated_at: new Date().toISOString() });
    if (error) throw new WorkError('연차 정보를 저장하지 못했습니다.', 409);
    return { saved: true };
  }
  const rows = Array.isArray(body.rows) ? body.rows : [body];
  if (rows.length < 1 || rows.length > 500) throw new WorkError('한 번에 500줄까지 등록할 수 있습니다.');
  const prepared = rows.map((r, i) => {
    const hours = Number(r.hours);
    if (!text(r.name, 120) || !['발생', '사용'].includes(r.kind) || !isDate(r.date) || !r.date || !(hours > 0 && hours <= 400) || !isDate(r.expires_on)) throw new WorkError(`${i + 1}번째 줄을 확인해 주세요. (이름·구분·일자·시간)`);
    return { person_name: text(r.name, 120), person_email: text(r.email, 254).toLowerCase() || null, department: text(r.dept, 120) || null, kind: r.kind, on_date: r.date, hours,
      reason: text(r.reason, 300) || null, expires_on: r.expires_on || null, source: text(r.source, 60) || '직접 입력' };
  });
  const { error } = await ctx.db.from('p2_leave_ledger').insert(prepared);
  if (error) throw new WorkError('휴가 원장을 저장하지 못했습니다.', 409);
  return { saved: prepared.length };
}

// ── 법인카드 ─────────────────────────────────────────
async function expensesGet(ctx, query) {
  if (query.receipt) {
    const path = text(query.receipt, 300);
    if (!path.startsWith(`${ctx.id}/`) && !ctx.manage) throw new WorkError('권한이 없습니다.', 403);
    const { data, error } = await ctx.db.storage.from('p2-receipts').createSignedUrl(path, 120);
    if (error) throw new WorkError('영수증을 열 수 없습니다.', 404);
    return { url: data.signedUrl };
  }
  const page = Number(query.page || 0);
  if (!Number.isInteger(page) || page < 0 || page > 2000) throw new WorkError('페이지를 확인해 주세요.');
  const rows = must(await ctx.db.from('p2_expenses').select('id,spent_on,store,amount,card_last4,account,project,purpose,receipt_path,created_email,created_at')
    .order('created_at', { ascending: false }).order('id').range(page * 20, page * 20 + 20));
  return { rows: rows.slice(0, 20), more: rows.length > 20, manage: ctx.manage, ocr: receiptOcrConfigured(), accounts: ACCOUNTS };
}
async function expensesPost(ctx, body, deps) {
  if (body.action === 'read') {
    const mime = ['image/jpeg', 'image/png', 'image/webp'].includes(body.mimeType) ? body.mimeType : null;
    if (!mime || typeof body.dataBase64 !== 'string' || !body.dataBase64) throw new WorkError('사진을 확인해 주세요.');
    try { return await readReceipt({ base64: body.dataBase64, mimeType: mime }, deps); }
    catch (error) { throw new WorkError(error.message, error.code === 'NOT_CONFIGURED' ? 412 : 422); }
  }
  if (body.action === 'delete') {
    const { error, data } = await ctx.db.from('p2_expenses').delete().eq('id', text(body.id, 40)).select('id');
    if (error || !data?.length) throw new WorkError('삭제하지 못했습니다.', 409);
    return { saved: true };
  }
  const { issues, row } = validateExpense(body);
  if (issues.length) throw new WorkError(issues.join(' '));
  let receipt = null;
  if (body.dataBase64) {
    const mime = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[body.mimeType];
    if (!mime || body.dataBase64.length * 0.75 > 4 * 1024 * 1024) throw new WorkError('영수증 사진은 JPG·PNG·WebP 4MB 이하만 올릴 수 있습니다.');
    receipt = `${ctx.id}/${row.spent_on}_${crypto.randomUUID()}.${mime}`;
    const { error } = await ctx.db.storage.from('p2-receipts').upload(receipt, Buffer.from(body.dataBase64, 'base64'), { contentType: body.mimeType });
    if (error) throw new WorkError('영수증 사진을 저장하지 못했습니다.', 503);
  }
  const { error } = await ctx.db.from('p2_expenses').insert({ ...row, receipt_path: receipt, created_by: ctx.id, created_email: ctx.email ?? '' });
  if (error) {
    if (receipt) await ctx.db.storage.from('p2-receipts').remove([receipt]);
    throw new WorkError('지출을 저장하지 못했습니다.', 409);
  }
  return { saved: true };
}

// ── 제안서 구성 ──────────────────────────────────────
async function proposalPost(ctx, body) {
  const ids = (v) => { if (!Array.isArray(v) || v.length > 30 || v.some((x) => typeof x !== 'string' || x.length > 180)) throw new WorkError('선택한 항목을 확인해 주세요.'); return v; };
  const staffIds = ids(body.staffIds ?? []), perfIds = ids(body.performanceIds ?? []);
  const [staff, perf] = await Promise.all([
    staffIds.length ? ctx.db.from('p2_people').select('employee_id,name,department,position').in('employee_id', staffIds).eq('employment_status', '재직') : { data: [] },
    perfIds.length ? ctx.db.from('p2_performance').select('record_key,title,client,year').in('record_key', perfIds) : { data: [] },
  ]);
  const spec = extractSpec({ text: text(body.text, 200000), forms: Array.isArray(body.forms) ? body.forms.slice(0, 30) : [] });
  const slides = buildOutline({ bidName: text(body.bidName, 200), spec, staff: must(staff), performance: must(perf), company: text(body.company, 60) });
  const edited = Array.isArray(body.slides) ? body.slides.slice(0, 40).map((s) => ({ type: 'custom', title: text(s.title, 120), bullets: (Array.isArray(s.bullets) ? s.bullets : []).slice(0, 10).map((b) => text(b, 200)).filter(Boolean) })) : null;
  if (body.action === 'build') {
    const bytes = buildPptx(edited?.length ? edited : slides, Object.hasOwn(THEMES, body.theme) ? body.theme : 'navy');
    const fileName = `${text(body.bidName, 40).replace(/[\\/:*?"<>|]/g, ' ') || '제안서'}_초안.pptx`;
    await logActivity(ctx.db, { action: 'proposal.pptx', label: `제안서 초안 PPTX · ${(edited?.length ? edited : slides).length}장`, fileName, format: 'pptx' });
    return { fileName, dataBase64: Buffer.from(bytes).toString('base64') };
  }
  return { slides, spec, themes: Object.entries(THEMES).map(([id, t]) => ({ id, label: t.label })) };
}

export const areas = {
  dashboard: { get: dashboard },
  charts: { get: charts },
  checks: { get: checks },
  search: { get: search },
  bids: { get: bidsGet, post: bidsPost },
  documents: { get: documentsGet, post: documentsPost },
  leave: { get: leaveGet, post: leavePost },
  expenses: { get: expensesGet, post: expensesPost },
  proposal: { post: proposalPost },
};

export async function handleWork({ area, method, query, body, ctx, deps = {} }) {
  const handler = Object.hasOwn(areas, area) ? areas[area][method.toLowerCase()] : null;
  if (!handler) throw new WorkError('지원하지 않는 요청입니다.', 404);
  return handler(ctx, method === 'GET' ? query : body, deps);
}
