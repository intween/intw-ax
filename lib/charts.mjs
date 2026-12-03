// 차트 카드용 순수 함수: 금액 표기, 상위 N + 기타 묶기, 한 줄 요약.

/** 원 단위 금액을 억/만원으로 읽기 쉽게 표기한다. */
export function formatWon(value) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n) || n <= 0) return '0원';
  const eok = Math.floor(n / 1e8);
  const man = Math.floor((n % 1e8) / 1e4);
  if (eok > 0) return man > 0 ? `${eok.toLocaleString('ko-KR')}억 ${man.toLocaleString('ko-KR')}만원` : `${eok.toLocaleString('ko-KR')}억원`;
  if (man > 0) return `${man.toLocaleString('ko-KR')}만원`;
  return `${n.toLocaleString('ko-KR')}원`;
}

/** 축 눈금용 짧은 표기 (예: 12.5억, 3,400만). */
export function formatWonShort(value) {
  const n = Number(value) || 0;
  if (n >= 1e8) return `${Number((n / 1e8).toFixed(1)).toLocaleString('ko-KR')}억`;
  if (n >= 1e4) return `${Math.round(n / 1e4).toLocaleString('ko-KR')}만`;
  return n.toLocaleString('ko-KR');
}

/** count 내림차순 상위 max-1개 + 나머지는 '기타'로 합친다. */
export function topWithOther(rows, max = 6, otherLabel = '기타') {
  const clean = (rows ?? []).filter((r) => r && Number(r.count) > 0).map((r) => ({ ...r, count: Number(r.count), amount: Number(r.amount) || 0 }));
  clean.sort((a, b) => b.count - a.count);
  if (clean.length <= max) return clean;
  const head = clean.slice(0, max - 1);
  const rest = clean.slice(max - 1);
  const other = head.find((r) => r.label === otherLabel);
  const sum = (key) => rest.reduce((s, r) => s + r[key], 0);
  if (other) { other.count += sum('count'); other.amount += sum('amount'); return head; }
  return [...head, { label: otherLabel, count: sum('count'), amount: sum('amount') }];
}

export function percent(part, total) {
  return total > 0 ? Math.round((part / total) * 100) : 0;
}

/** 연도별 건수 한 줄 요약. rows: [{year,count}] 오름차순. */
export function yearTakeaway(rows) {
  const list = [...(rows ?? [])].filter((r) => r.year).sort((a, b) => String(a.year).localeCompare(String(b.year)));
  if (!list.length) return '';
  const last = list.at(-1);
  const prev = list.at(-2);
  if (!prev || Number(prev.year) !== Number(last.year) - 1) return `${last.year}년 실적 ${last.count}건`;
  const diff = last.count - prev.count;
  return `${last.year}년 실적 ${last.count}건, 전년 대비 ${diff > 0 ? `+${diff}건` : diff < 0 ? `${diff}건` : '변동 없음'}`;
}

export function shareTakeaway(rows, unit, noun) {
  const total = (rows ?? []).reduce((s, r) => s + Number(r.count || 0), 0);
  if (!total) return '';
  const top = [...rows].sort((a, b) => b.count - a.count)[0];
  return `${noun} 중 ${top.label} ${percent(top.count, total)}% (${top.count}${unit})`;
}

/** 스크린 리더용 요약 문장. */
export function describeSeries(title, rows, unit = '건') {
  if (!rows?.length) return `${title}: 데이터 없음`;
  return `${title}: ${rows.map((r) => `${r.label} ${r.count}${unit}`).join(', ')}`;
}
