'use client';
import { useMemo, useState } from 'react';
import { eligibleFor, explain, reasonFor, scoreSelection } from '../../modules/rfp/evaluation';

/**
 * 평가기준 체크리스트: 평가요소마다 인정되는 우리 실적을 이유·예상 점수와 함께 보이고,
 * 체크를 바꾸면 점수를 바로 다시 계산한다. 마지막에 한 번에 서식을 채운다.
 */
export function EvalPanel({ data, parsed, disabled, onApply }) {
  const { criteria, candidates } = data;
  const [checked, setChecked] = useState(() => new Set(data.selectedIds));
  const [open, setOpen] = useState({}), [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const ids = [...checked];
  const now = useMemo(() => new Date(), []);
  const result = useMemo(() => scoreSelection(criteria, candidates, ids, { now }), [criteria, candidates, ids.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = id => setChecked(set => { const next = new Set(set); next.has(id) ? next.delete(id) : next.add(id); return next; });
  const lines = explain(criteria, result, parsed);
  const byId = new Map(candidates.map(c => [c.id, c]));
  const order = [...checked].map(id => byId.get(id)).filter(Boolean);

  return <div className="rfp-eval">
    <div className={`rfp-eval-score ${result.percent >= 80 ? 'good' : ''}`} role="status">
      <strong>{criteria.length ? `예상 ${result.total} / ${result.max}점 (${result.percent}%)` : '평가요소를 찾지 못했습니다'}</strong>
      <span className="rfp-bar"><i style={{ width: `${criteria.length ? result.percent : 0}%` }} /></span>
      <small className="muted">실적 {checked.size}건 선택</small>
    </div>
    <input type="search" className="rfp-search" placeholder="후보 실적 검색" aria-label="후보 실적 검색" value={query} onChange={e => setQuery(e.target.value)} />
    <ul className="rfp-eval-why">{lines.map((line, i) => <li key={i}>{line}</li>)}</ul>
    {result.per.map((p, i) => {
      const c = criteria[i];
      const pool = candidates.filter(cand => eligibleFor(c, cand, now) && `${cand.taskName} ${cand.client}`.toLowerCase().includes(q)).sort((a, b) => (checked.has(b.id) - checked.has(a.id)) || b.score - a.score);
      const setMany = (list, on) => setChecked(set => { const next = new Set(set); for (const cand of list) on ? next.add(cand.id) : next.delete(cand.id); return next; });
      const shown = open[c.id] ? pool : pool.slice(0, 5);
      return <section className="rfp-crit" key={c.id}>
        <h4>{c.label} <span className="rfp-tag">{p.score} / {p.max}점</span></h4>
        <p className="muted">{p.note || '인정되는 실적이 없습니다.'}{p.gap ? ` · ${p.gap}` : ''}{c.windowYears ? ` · 최근 ${c.windowYears}년 이내만 인정` : ''}</p>
        {!pool.length && <p className="muted">{q ? '검색 결과가 없습니다.' : '이 평가요소에 맞는 실적이 없습니다.'}</p>}
        {pool.length > 0 && <div className="rfp-row rfp-tight"><button type="button" disabled={disabled || pool.every(cand => checked.has(cand.id))} onClick={() => setMany(pool, true)}>전체 선택{q ? ' (검색 결과)' : ''} {pool.filter(cand => checked.has(cand.id)).length} / {pool.length}</button><button type="button" disabled={disabled || !pool.some(cand => checked.has(cand.id))} onClick={() => setMany(pool, false)}>선택 해제</button></div>}
        <ul className="rfp-crit-list">{shown.map(cand => {
          const on = checked.has(cand.id), flip = new Set(checked); on ? flip.delete(cand.id) : flip.add(cand.id);
          const delta = scoreSelection([c], candidates, [...flip], { now }).total - p.score;
          return <li key={cand.id}><label>
            <input type="checkbox" checked={on} disabled={disabled} onChange={() => toggle(cand.id)} />
            <span><strong>{cand.taskName}</strong> <small className="muted">{cand.client || '발주처 미기재'}</small><br />
              <small className="muted">{reasonFor(c, cand)}</small></span>
            <span className={`rfp-delta ${delta > 0 ? 'up' : delta < 0 ? 'down' : ''}`}>{delta === 0 ? (on ? '점수 변화 없음' : '+0점') : `${on ? '해제 시' : '추가 시'} ${delta > 0 ? '+' : ''}${delta}점`}</span>
          </label></li>;
        })}</ul>
        {pool.length > 5 && <button type="button" onClick={() => setOpen({ ...open, [c.id]: !open[c.id] })}>{open[c.id] ? '접기' : `후보 ${pool.length - 5}건 더 보기`}</button>}
      </section>;
    })}
    {parsed?.other?.length > 0 && <details><summary>실적과 무관한 평가항목(참고)</summary>
      <ul>{parsed.other.map(o => <li key={o.label}>{o.label} {o.max}점 — 제안서 본문으로 대응하는 항목입니다.</li>)}</ul></details>}
    <div className="rfp-row">
      <button className="primary" disabled={disabled || !checked.size} onClick={() => onApply(order.map(c => c.id))}>선택한 실적 {checked.size}건으로 서식 채워 내려받기</button>
      <button type="button" disabled={disabled} onClick={() => setChecked(new Set(data.selectedIds))}>추천 조합으로 되돌리기</button>
    </div>
    <small className="muted">금액·기간은 실적 명부 기준이며, 공공기관 여부는 발주처 이름으로 추정했습니다. 점수는 평가표 해석에 따른 예상치입니다.</small>
  </div>;
}
