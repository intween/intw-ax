'use client';

import { useId, useState } from 'react';

// 의존성 없는 SVG 차트. 색은 globals.css 맨 위의 --chart-* 변수 한 곳에서만 정한다(파랑 → 네이비 → 연한 파랑 → 회색).
// 단색 평면 채우기만 쓰고, 색에만 의존하지 않도록 값과 범례 텍스트를 함께 표시한다.
export const SHADES = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)', 'var(--chart-6)', 'var(--chart-7)'];
const shade = (i) => SHADES[i % SHADES.length];
const num = (v) => Number(v).toLocaleString('ko-KR');

function Table({ caption, head, rows }) {
  return <div className="cc-sr"><table><caption>{caption}</caption>
    <thead><tr>{head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
    <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => j ? <td key={j}>{c}</td> : <th key={j} scope="row">{c}</th>)}</tr>)}</tbody></table></div>;
}

export function ChartCard({ title, takeaway, children, actions }) {
  const id = useId();
  return <section className="cc-card" aria-labelledby={id}>
    <header><div><h3 id={id}>{title}</h3>{takeaway && <p className="cc-take">{takeaway}</p>}</div>{actions}</header>
    {children}
  </section>;
}

export function ChartEmpty({ children = '표시할 데이터가 없습니다.' }) {
  return <p className="cc-empty">{children}</p>;
}

function useActive() {
  const [active, setActive] = useState(null);
  return { active, bind: (i) => ({
    onMouseEnter: () => setActive(i), onMouseLeave: () => setActive(null),
    onFocus: () => setActive(i), onBlur: () => setActive(null), tabIndex: 0,
  }) };
}

/** 세로 막대. rows: [{label, value, detail?}] */
export function BarChart({ rows, label, valueLabel = (v) => `${num(v)}건`, axisLabel = (v) => num(Math.round(v)) }) {
  const { active, bind } = useActive();
  if (!rows.length) return <ChartEmpty />;
  const W = 480, H = 220, pad = { l: 40, r: 8, t: 14, b: 28 };
  const max = Math.max(...rows.map((r) => r.value), 1);
  const step = (W - pad.l - pad.r) / rows.length;
  const bw = Math.min(44, step * 0.62);
  const y = (v) => pad.t + (H - pad.t - pad.b) * (1 - v / max);
  const ticks = [0, 0.5, 1].map((f) => max * f);
  const tip = active != null ? rows[active] : null;
  return <div className="cc-wrap">
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} className="cc-svg">
      {ticks.map((t) => <g key={t}><line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} className="cc-grid" /><text x={pad.l - 6} y={y(t) + 4} textAnchor="end" className="cc-axis">{axisLabel(t)}</text></g>)}
      {rows.map((r, i) => {
        const x = pad.l + step * i + (step - bw) / 2;
        return <g key={r.label} {...bind(i)} aria-label={`${r.label} ${valueLabel(r.value)}`} className="cc-hit">
          <rect x={pad.l + step * i} y={pad.t} width={step} height={H - pad.t - pad.b} fill="transparent" />
          <rect x={x} y={y(r.value)} width={bw} height={Math.max(0, H - pad.b - y(r.value))} rx="2" style={{ fill: active === i ? 'var(--chart-accent)' : 'var(--chart-1)' }} />
          <text x={x + bw / 2} y={y(r.value) - 4} textAnchor="middle" className="cc-val">{valueLabel(r.value)}</text>
          <text x={x + bw / 2} y={H - 9} textAnchor="middle" className="cc-axis">{r.label}</text>
        </g>;
      })}
    </svg>
    <p className="cc-tip" aria-live="polite">{tip ? `${tip.label}: ${valueLabel(tip.value)}${tip.detail ? ` · ${tip.detail}` : ''}` : '막대에 마우스를 올리거나 선택하면 정확한 값이 보입니다.'}</p>
    <Table caption={label} head={['항목', '값']} rows={rows.map((r) => [r.label, valueLabel(r.value)])} />
  </div>;
}

/** 가로 막대(순위). rows: [{label, value, detail?}] */
export function HBarChart({ rows, label, valueLabel = (v) => `${num(v)}건` }) {
  const { active, bind } = useActive();
  if (!rows.length) return <ChartEmpty />;
  const max = Math.max(...rows.map((r) => r.value), 1);
  return <div className="cc-wrap">
    <ol className="cc-hbars" aria-label={label}>
      {rows.map((r, i) => <li key={r.label} {...bind(i)} className={active === i ? 'on' : ''}
        title={`${r.label}: ${valueLabel(r.value)}${r.detail ? ` · ${r.detail}` : ''}`}>
        <span className="cc-hl">{r.label}</span>
        <span className="cc-track"><i style={{ width: `${Math.max(2, (r.value / max) * 100)}%` }} /></span>
        <b>{valueLabel(r.value)}</b>
        {r.detail && <small>{r.detail}</small>}
      </li>)}
    </ol>
  </div>;
}

/** 도넛. rows: [{label, value}] */
export function DonutChart({ rows, label, unit = '건', center }) {
  const { active, bind } = useActive();
  const total = rows.reduce((s, r) => s + r.value, 0);
  if (!total) return <ChartEmpty />;
  const R = 48, C = 2 * Math.PI * R;
  let offset = 0;
  const cur = active != null ? rows[active] : null;
  return <div className="cc-donut">
    <svg viewBox="0 0 140 140" role="img" aria-label={label} className="cc-svg cc-ring">
      <g transform="rotate(-90 70 70)">
        {rows.map((r, i) => {
          const len = (r.value / total) * C;
          const el = <circle key={r.label} cx="70" cy="70" r={R} fill="none" style={{ stroke: shade(i) }} strokeWidth={active === i ? 26 : 22}
            strokeDasharray={`${Math.max(0, len - (rows.length > 1 ? 1.5 : 0))} ${C}`} strokeDashoffset={-offset} {...bind(i)} className="cc-hit"
            aria-label={`${r.label} ${r.value}${unit} ${Math.round((r.value / total) * 100)}%`} />;
          offset += len;
          return el;
        })}
      </g>
      <text x="70" y="66" textAnchor="middle" className="cc-center">{cur ? `${Math.round((cur.value / total) * 100)}%` : total.toLocaleString('ko-KR')}</text>
      <text x="70" y="84" textAnchor="middle" className="cc-axis">{cur ? cur.label.slice(0, 8) : (center ?? `총 ${unit}`)}</text>
    </svg>
    <ul className="cc-legend">
      {rows.map((r, i) => <li key={r.label} {...bind(i)} className={active === i ? 'on' : ''}>
        <i style={{ background: shade(i) }} aria-hidden="true" /><span>{r.label}</span><b>{num(r.value)}{unit} · {Math.round((r.value / total) * 100)}%</b>
      </li>)}
    </ul>
    <Table caption={label} head={['항목', unit, '비율']} rows={rows.map((r) => [r.label, r.value, `${Math.round((r.value / total) * 100)}%`])} />
  </div>;
}
