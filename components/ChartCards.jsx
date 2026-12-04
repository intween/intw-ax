'use client';

import { useEffect, useState } from 'react';
import { BarChart, ChartCard, ChartEmpty, DonutChart, HBarChart } from './charts';
import { describeSeries, formatWon, formatWonShort, shareTakeaway, topWithOther, yearTakeaway } from '../lib/charts.mjs';

async function load(query) {
  const response = await fetch(`/api/work/charts${query}`, { cache: 'no-store' });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || '차트를 불러오지 못했습니다.');
  return result;
}

function useCharts(query) {
  const [state, setState] = useState({ data: null, error: '' });
  useEffect(() => {
    let live = true;
    load(query).then((data) => live && setState({ data, error: '' })).catch((e) => live && setState({ data: null, error: e.message }));
    return () => { live = false; };
  }, [query]);
  return state;
}

const toRows = (rows) => (rows ?? []).map((r) => ({ label: String(r.label), count: Number(r.count), amount: Number(r.amount) || 0 }));

function Status({ state }) {
  if (state.error) return <p className="portal-error" role="alert">{state.error}</p>;
  if (!state.data) return <p className="muted" role="status">차트를 불러오는 중…</p>;
  return null;
}

function useChecks(enabled) {
  const [state, setState] = useState(null);
  useEffect(() => {
    if (!enabled) return undefined;
    let live = true;
    fetch('/api/work/checks', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((d) => live && setState(d)).catch(() => {});
    return () => { live = false; };
  }, [enabled]);
  return state;
}

/** 데이터 점검: 비어 있거나 겹치는 항목을 보여 준다. 다 채워지면 '확인할 항목 없음'만 남는다. */
export function DataCheck({ kind }) {
  const d = useChecks(true);
  if (!d) return null;
  const items = kind === 'people'
    ? (d.people ?? []).map((p) => ({ id: p.id, label: `${p.id} ${p.name}`, note: p.missing.join(', ') }))
    : [...(d.duplicates ?? []).map((g) => ({ id: g.keys.join('-'), label: `순번 ${g.keys.join(', ')}`, note: `중복 의심 — ${g.title}` })),
      ...(d.performance ?? []).map((p) => ({ id: p.key, label: `순번 ${p.key}`, note: `${p.missing.join(', ')} 없음 — ${p.title}` }))];
  const title = kind === 'people' ? '인력 데이터 점검' : '실적 데이터 점검';
  return <section className="cc-card dc-card" aria-label={title}>
    <header><h3>{title}</h3><span className={items.length ? 'dc-badge warn' : 'dc-badge ok'}>{items.length ? `확인 필요 ${items.length}건` : '확인할 항목 없음'}</span></header>
    {items.length > 0 ? <>
      <p className="cc-take">{kind === 'people' ? (d.private_checked ? '재직자 기준 이메일·생년월일·성별·주소를 확인합니다.' : '재직자 기준 이메일을 확인합니다.') : '과업명·발주처·금액(숫자)·연도가 빈 실적과 중복 의심 실적입니다.'} 원본 자료를 확인해 채워 주세요.</p>
      <details className="dc-list"><summary>목록 보기</summary><ul>{items.map((i) => <li key={i.id}><b>{i.label}</b> <span>{i.note}</span></li>)}</ul></details>
    </> : <p className="cc-take">비어 있거나 겹치는 항목이 없습니다.</p>}
  </section>;
}

export function PerformanceCharts({ filterable = false }) {
  const [range, setRange] = useState({ from: '', to: '' });
  const query = `?from=${range.from}&to=${range.to}`;
  const state = useCharts(query);
  const d = state.data;
  const years = d?.by_year ?? [];
  const bounds = d?.year_bounds ?? {};
  const options = bounds.min ? Array.from({ length: Number(bounds.max) - Number(bounds.min) + 1 }, (_, i) => String(Number(bounds.min) + i)) : [];
  const total = years.reduce((s, r) => s + r.count, 0);
  const categories = topWithOther(toRows(d?.by_category), 6);
  const evidence = toRows(d?.by_evidence);
  const clients = toRows(d?.top_clients);
  const amountYears = years.filter((r) => Number(r.amount) > 0);
  const amountTotal = years.reduce((s, r) => s + Number(r.amount || 0), 0);
  return <div>
    {filterable && options.length > 0 && <div className="cc-filters">
      <label>시작 연도<select value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })}><option value="">전체</option>{options.map((y) => <option key={y}>{y}</option>)}</select></label>
      <label>끝 연도<select value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })}><option value="">전체</option>{options.map((y) => <option key={y}>{y}</option>)}</select></label>
    </div>}
    <Status state={state} />
    {d && (total === 0 ? <ChartEmpty>선택한 기간에 등록된 실적이 없습니다.</ChartEmpty> : <div className="cc-grid-wrap">
      <ChartCard title="연도별 실적 건수" takeaway={yearTakeaway(years)}>
        <BarChart rows={years.map((r) => ({ label: String(r.year), value: r.count, detail: Number(r.amount) > 0 ? `금액 ${formatWon(r.amount)}` : undefined }))}
          label={`연도별 실적 건수. ${years.map((r) => `${r.year}년 ${r.count}건`).join(', ')}`} />
      </ChartCard>
      <ChartCard title="연도별 계약 금액" takeaway={amountTotal > 0 ? `합계 ${formatWon(amountTotal)} (금액이 숫자로 적힌 실적만 집계)` : '금액이 숫자로 입력된 실적이 없습니다.'}>
        {amountYears.length ? <BarChart rows={amountYears.map((r) => ({ label: String(r.year), value: Number(r.amount), detail: `${r.count}건` }))}
          valueLabel={formatWonShort} axisLabel={formatWonShort}
          label={`연도별 계약 금액. ${amountYears.map((r) => `${r.year}년 ${formatWon(r.amount)}`).join(', ')}`} /> : <ChartEmpty />}
      </ChartCard>
      {categories.length > 1 && <ChartCard title="분야별 실적" takeaway={shareTakeaway(categories, '건', '전체 실적')}>
        <DonutChart rows={categories.map((r) => ({ label: r.label, value: r.count }))} label={describeSeries('분야별 실적', categories)} />
      </ChartCard>}
      {evidence.length > 0 && <ChartCard title="실적 증빙 현황" takeaway={shareTakeaway(evidence, '건', '전체 실적')}>
        <DonutChart rows={evidence.map((r) => ({ label: r.label, value: r.count }))} label={describeSeries('실적 증빙 현황', evidence)} />
      </ChartCard>}
      <ChartCard title="상위 발주처" takeaway={clients[0] ? `가장 많은 발주처는 ${clients[0].label} (${clients[0].count}건)` : ''}>
        <HBarChart rows={clients.map((r) => ({ label: r.label, value: r.count, detail: r.amount > 0 ? `금액 ${formatWon(r.amount)}` : undefined }))}
          label={describeSeries('상위 발주처', clients)} />
      </ChartCard>
    </div>)}
  </div>;
}

export function PeopleCharts() {
  const state = useCharts('');
  const d = state.data;
  const dept = toRows(d?.people_by_department);
  const pos = toRows(d?.people_by_position);
  const work = toRows(d?.people_by_work_type);
  const total = work.reduce((s, r) => s + r.count, 0);
  const deptTop = topWithOther(dept, 8, '그 외 부서');
  return <div>
    <Status state={state} />
    {d && (total === 0 ? <ChartEmpty>재직 중인 인력 데이터가 없습니다.</ChartEmpty> : <div className="cc-grid-wrap">
      <ChartCard title="부서별 인원" takeaway={dept[0] ? `재직 ${total}명, 가장 큰 부서는 ${dept[0].label} (${dept[0].count}명)` : ''}>
        <HBarChart rows={deptTop.map((r) => ({ label: r.label, value: r.count }))} valueLabel={(v) => `${v.toLocaleString("ko-KR")}명`} label={describeSeries('부서별 인원', deptTop, '명')} />
      </ChartCard>
      <ChartCard title="상근·비상근" takeaway={shareTakeaway(work, '명', '재직자')}>
        <DonutChart rows={work.map((r) => ({ label: r.label, value: r.count }))} unit="명" center="재직자" label={describeSeries('상근·비상근', work, '명')} />
      </ChartCard>
      <ChartCard title="직급 분포" takeaway={shareTakeaway(pos, '명', '재직자')}>
        <DonutChart rows={topWithOther(pos, 6).map((r) => ({ label: r.label, value: r.count }))} unit="명" center="재직자" label={describeSeries('직급 분포', pos, '명')} />
      </ChartCard>
    </div>)}
  </div>;
}
