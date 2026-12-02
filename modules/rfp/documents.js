/** 입찰행정서류 유효기간 — Documents.gs 이식. 시트의 굳은 D-day를 쓰지 않고 만료일에서 다시 계산한다. */
export const DOC_IMMINENT_DAYS = 60;
export function parseDate(value) {
  const m = String(value ?? '').match(/(\d{4})\s*[.\-\/년]\s*(\d{1,2})\s*[.\-\/월]\s*(\d{1,2})/);
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCMonth() === +m[2] - 1 ? d : null;
}
export function daysUntil(expiry, today = new Date()) {
  const kst = new Date(today.getTime() + 9 * 3600_000);
  const base = Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), kst.getUTCDate());
  return Math.round((expiry.getTime() - base) / 86400000);
}
export function docStatus(dday) {
  if (dday === null) return 'none';
  if (dday < 0) return 'expired';
  return dday <= DOC_IMMINENT_DAYS ? 'imminent' : 'normal';
}
export const STATUS_LABEL = { expired: '만료', imminent: '만료 임박', normal: '정상', none: '유효기간 없음' };
/** items: [{name, org, issuedDate, expiryDate, note}] — URL·파일은 다루지 않는다. */
export function evaluateDocuments(items, today = new Date()) {
  return (Array.isArray(items) ? items.slice(0, 500) : []).filter(i => String(i?.name || '').trim()).map(i => {
    const expiry = parseDate(i.expiryDate), dday = expiry ? daysUntil(expiry, today) : null, note = String(i.note || '');
    return { name: String(i.name).trim().slice(0, 200), org: String(i.org || '').slice(0, 100), issuedDate: String(i.issuedDate || '').slice(0, 20),
      expiryDate: expiry ? expiry.toISOString().slice(0, 10) : '', dday, status: docStatus(dday), needsCheck: note.includes('확인필요') };
  }).sort((a, b) => (a.dday ?? 1e9) - (b.dday ?? 1e9));
}
