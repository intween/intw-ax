// 보상휴가 잔여(FIFO 차감)와 연차 소진 기한 — Leave.gs / AnnualLeave.gs 이식. 차감은 결정하지 않고 원장을 다시 셀 뿐이다.
export const LEAVE_DEFAULTS = { validMonths: 6, hoursPerDay: 8 };
const toDate = (v) => { const m = String(v ?? '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null; };
const ymd = (d) => (d ? d.toISOString().slice(0, 10) : '');
const days = (a, b) => Math.round((b - a) / 86400000);
export function addMonths(date, n) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + n, 1));
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(date.getUTCDate(), last));
  return d;
}
export const kstToday = (now = new Date()) => { const k = new Date(now.getTime() + 9 * 3600_000); return new Date(Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate())); };

/** rows: [{person_name, department, kind, on_date, hours, reason, expires_on}] */
export function computeLeave(rows, { now = new Date(), validMonths = LEAVE_DEFAULTS.validMonths, hoursPerDay = LEAVE_DEFAULTS.hoursPerDay } = {}) {
  const today = kstToday(now), byPerson = new Map();
  for (const row of rows) {
    const date = toDate(row.on_date), hours = Number(row.hours), name = String(row.person_name ?? '').trim();
    if (!name || !date || !(hours > 0)) continue;
    const p = byPerson.get(name) ?? { name, dept: '', grants: [], uses: [] };
    byPerson.set(name, p);
    p.dept ||= row.department ?? '';
    if (row.kind === '사용') p.uses.push({ date, hours });
    else if (row.kind === '발생') p.grants.push({ date, hours, left: hours, expiry: toDate(row.expires_on) ?? addMonths(date, validMonths) });
  }
  const people = [...byPerson.values()].map((p) => {
    p.grants.sort((a, b) => a.date - b.date);
    p.uses.sort((a, b) => a.date - b.date);
    let over = 0;
    for (const use of p.uses) {
      let need = use.hours;
      for (const g of p.grants) {
        if (need <= 0) break;
        if (g.left <= 0 || g.expiry < use.date) continue;
        const take = Math.min(g.left, need);
        g.left -= take; need -= take;
      }
      over += need;
    }
    let granted = 0, used = 0, expired = 0, left = 0, soon = 0, next = null;
    for (const g of p.grants) {
      granted += g.hours;
      if (g.left <= 0) continue;
      if (g.expiry < today) { expired += g.left; continue; }
      left += g.left;
      if (days(today, g.expiry) <= 30) soon += g.left;
      if (!next || g.expiry < next) next = g.expiry;
    }
    for (const u of p.uses) used += u.hours;
    return { name: p.name, dept: p.dept, grantedHours: granted, usedHours: used, expiredHours: expired, leftHours: left, soonHours: soon, overHours: over,
      leftDays: Math.round((left / hoursPerDay) * 10) / 10, nextExpiry: ymd(next), nextExpiryDays: next ? days(today, next) : null };
  }).sort((a, b) => b.soonHours - a.soonHours || b.leftHours - a.leftHours);
  return { asOf: ymd(today), people, totals: {
    people: people.length, leftHours: people.reduce((s, p) => s + p.leftHours, 0),
    soonPeople: people.filter((p) => p.soonHours > 0).length, expiredHours: people.reduce((s, p) => s + p.expiredHours, 0),
    overPeople: people.filter((p) => p.overHours > 0).length } };
}

/** '현재부터 ~ 2027.05.01.' 처럼 글자가 섞인 칸에서 마지막 날짜. */
export function lastDateIn(text) {
  const all = [...String(text ?? '').matchAll(/(\d{4})\s*[.\-\/]\s*(\d{1,2})\s*[.\-\/]\s*(\d{1,2})/g)];
  const m = all.at(-1);
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCMonth() === +m[2] - 1 ? ymd(d) : null;
}

/** 연차 소진 기한: 6개월 전·3개월 전 마일스톤과 현재 단계. */
export function annualStatus(deadlineOn, now = new Date()) {
  const deadline = toDate(deadlineOn);
  if (!deadline) return { stage: 'none', label: '기한 미입력', daysLeft: null };
  const today = kstToday(now), daysLeft = days(today, deadline);
  if (daysLeft < 0) return { stage: 'expired', label: '기한 지남', daysLeft };
  if (today >= addMonths(deadline, -3)) return { stage: 'm3', label: '3개월 이내', daysLeft };
  if (today >= addMonths(deadline, -6)) return { stage: 'm6', label: '6개월 이내', daysLeft };
  return { stage: 'ok', label: '여유', daysLeft };
}
