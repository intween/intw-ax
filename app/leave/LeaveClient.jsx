'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Feedback, Help, useWork, workApi } from '../../components/work';

const STAGE = { none: ['기한 미입력', ''], ok: ['여유', 'ok'], m6: ['6개월 이내', 'warn'], m3: ['3개월 이내', 'warn'], expired: ['기한 지남', 'bad'] };
const today = () => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);

/** 엑셀에서 복사한 줄(탭 구분): 이름 부서 구분 일자 시간 사유 유효기한 이메일 */
export function parsePaste(text) {
  return String(text).split(/\r?\n/).map((l) => l.split('\t').map((c) => c.trim())).filter((c) => c.some(Boolean) && c[2] !== '구분')
    .map(([name, dept, kind, date, hours, reason, expires_on, email]) => ({ name, dept, kind, date, hours: Number(String(hours).replace(/,/g, '')), reason, expires_on: expires_on || '', email, source: '붙여넣기' }));
}

export default function LeaveClient({ manage }) {
  const w = useWork();
  const [data, setData] = useState(null), [q, setQ] = useState(''), [filter, setFilter] = useState('');
  const [row, setRow] = useState({ name: '', dept: '', kind: '발생', date: today(), hours: '', reason: '', email: '' });
  const [paste, setPaste] = useState('');
  const [annual, setAnnual] = useState({ name: '', email: '', period_label: '', deadline_on: '', total_days: '', remaining_days: '' });
  const load = useCallback(() => w.run('불러오는 중', async () => setData(await workApi('leave'))), [w.run]);
  useEffect(() => { load(); }, [load]);
  const people = useMemo(() => (data?.people ?? []).filter((p) => (!q || `${p.name}${p.dept}`.includes(q.trim()))
    && (!filter || (filter === 'soon' ? p.soonHours > 0 : filter === 'left' ? p.leftHours > 0 : p.overHours > 0))), [data, q, filter]);
  const post = (label, body, ok) => w.run(label, async () => { await workApi('leave', { body }); await load(); }, ok);
  const h = (n) => `${Math.round(n * 10) / 10}시간`;
  return <>
    <section className="portal-card">
      <div className="portal-heading"><h2>보상휴가 잔여 <Help label="보상휴가">먼저 생긴 휴가부터 쓰는 방식(FIFO)으로 다시 계산합니다. 발생일부터 6개월이 지나면 소멸로 봅니다. ‘확인 필요’는 쓴 시간이 발생분보다 많아 원장이 맞지 않는 경우입니다. {!manage && '본인 기록만 보입니다.'}</Help></h2></div>
      <Feedback {...w} />
      {data && <div className="ax-stats">
        <div className="ax-stat"><small>잔여 합계 (일)</small><strong>{Math.round((data.totals.leftHours / 8) * 10) / 10}일</strong></div>
        <div className={`ax-stat${data.totals.soonPeople ? ' warn' : ''}`}><small>30일 내 소멸 임박</small><strong>{data.totals.soonPeople}명</strong></div>
        <div className={`ax-stat${data.totals.overPeople ? ' warn' : ''}`}><small>확인 필요</small><strong>{data.totals.overPeople}명</strong></div></div>}
      <div className="ax-filters"><label>이름·부서 검색<input type="search" value={q} onChange={(e) => setQ(e.target.value)} /></label>
        {[['', '전체'], ['soon', '소멸 임박'], ['left', '잔여 있음'], ['issue', '확인 필요']].map(([id, label]) => <button key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>)}</div>
      {data && (people.length ? <div className="table-wrap"><table><thead><tr><th>이름</th><th>부서</th><th>잔여</th><th>소멸 임박(30일)</th><th>가장 빠른 소멸일</th><th>소멸됨</th><th></th></tr></thead>
        <tbody>{people.map((p) => <tr key={p.name}><td>{p.name}</td><td>{p.dept || '—'}</td><td>{h(p.leftHours)} ({p.leftDays}일)</td>
          <td>{p.soonHours ? <span className="ax-badge warn">{h(p.soonHours)}</span> : '—'}</td><td>{p.nextExpiry ? `${p.nextExpiry} (D-${p.nextExpiryDays})` : '—'}</td>
          <td>{p.expiredHours ? h(p.expiredHours) : '—'}</td><td>{p.overHours ? <span className="ax-badge bad">확인 필요</span> : ''}</td></tr>)}</tbody></table></div>
        : <p className="portal-empty">{data.people.length ? '조건에 맞는 기록이 없습니다.' : '등록된 보상휴가 기록이 없습니다.'}</p>)}
    </section>
    {data?.annual.length > 0 && <section className="portal-card" style={{ marginTop: 16 }}>
      <h2>연차 소진 기한 <Help label="연차">담당자가 다우오피스를 보고 옮겨 적은 값입니다. 잔여 개수는 계산하지 않고 ‘지금 확인할 때인지’만 알려 줍니다.</Help></h2>
      <div className="table-wrap"><table><thead><tr><th>이름</th><th>연차 기간</th><th>소진 기한</th><th>남은 일수</th><th>상태</th><th>잔여(적어둔 값)</th></tr></thead>
        <tbody>{data.annual.map((a) => <tr key={a.person_name}><td>{a.person_name}</td><td>{a.period_label || '—'}</td><td>{a.deadline_on || '—'}</td>
          <td>{a.daysLeft == null ? '—' : a.daysLeft < 0 ? `${-a.daysLeft}일 지남` : `${a.daysLeft}일`}</td><td><span className={`ax-badge ${STAGE[a.stage][1]}`}>{STAGE[a.stage][0]}</span></td>
          <td>{a.remaining_days ?? '—'}{a.total_days != null ? ` / ${a.total_days}일` : ''}</td></tr>)}</tbody></table></div></section>}
    {manage && <section className="portal-card" style={{ marginTop: 16 }}>
      <h2>기록 추가</h2>
      <form className="ax-form-grid" onSubmit={(e) => { e.preventDefault(); post('저장 중', { rows: [{ ...row, hours: Number(row.hours) }] }, '저장했습니다.'); }}>
        <label>이름<input required value={row.name} onChange={(e) => setRow({ ...row, name: e.target.value })} /></label>
        <label>부서<input value={row.dept} onChange={(e) => setRow({ ...row, dept: e.target.value })} /></label>
        <label>구분<select value={row.kind} onChange={(e) => setRow({ ...row, kind: e.target.value })}><option>발생</option><option>사용</option></select></label>
        <label>일자<input type="date" required value={row.date} onChange={(e) => setRow({ ...row, date: e.target.value })} /></label>
        <label>시간<input type="number" required min="0.5" step="0.5" value={row.hours} onChange={(e) => setRow({ ...row, hours: e.target.value })} /></label>
        <label>회사 이메일 (본인 조회용)<input type="email" value={row.email} onChange={(e) => setRow({ ...row, email: e.target.value })} /></label>
        <label className="wide">사유<input value={row.reason} onChange={(e) => setRow({ ...row, reason: e.target.value })} /></label>
        <div className="wide"><button className="primary" disabled={Boolean(w.busy)}>추가</button></div></form>
      <details className="portal-import"><summary>엑셀에서 복사해 붙여넣기 <Help label="붙여넣기">열 순서: 이름, 부서, 구분(발생/사용), 일자(YYYY-MM-DD), 시간, 사유, 유효기한, 이메일. 머리글 줄은 자동으로 건너뜁니다.</Help></summary>
        <textarea rows={5} style={{ width: '100%' }} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder="이름⇥부서⇥구분⇥일자⇥시간⇥사유…" />
        <button disabled={!paste.trim() || Boolean(w.busy)} onClick={() => post('붙여넣은 기록 저장 중', { rows: parsePaste(paste) }, '붙여넣은 기록을 저장했습니다.').then(() => setPaste(''))}>붙여넣은 기록 등록</button></details>
      <h3>연차 소진 기한 입력</h3>
      <form className="ax-form-grid" onSubmit={(e) => { e.preventDefault(); post('저장 중', { action: 'annual', ...annual }, '저장했습니다.'); }}>
        <label>이름<input required value={annual.name} onChange={(e) => setAnnual({ ...annual, name: e.target.value })} /></label>
        <label>회사 이메일<input type="email" value={annual.email} onChange={(e) => setAnnual({ ...annual, email: e.target.value })} /></label>
        <label>연차 기간 문구 (예: 현재부터 ~ 2027.05.01.)<input value={annual.period_label} onChange={(e) => setAnnual({ ...annual, period_label: e.target.value })} /></label>
        <label>소진 기한 (비우면 위 문구의 마지막 날짜)<input type="date" value={annual.deadline_on} onChange={(e) => setAnnual({ ...annual, deadline_on: e.target.value })} /></label>
        <label>연차 개수<input type="number" step="0.5" min="0" value={annual.total_days} onChange={(e) => setAnnual({ ...annual, total_days: e.target.value })} /></label>
        <label>현재 남은 연차<input type="number" step="0.5" min="0" value={annual.remaining_days} onChange={(e) => setAnnual({ ...annual, remaining_days: e.target.value })} /></label>
        <div className="wide"><button className="primary" disabled={Boolean(w.busy)}>저장</button></div></form>
      {data?.recent.length > 0 && <><h3>최근 입력 기록</h3><div className="table-wrap"><table><thead><tr><th>이름</th><th>구분</th><th>일자</th><th>시간</th><th>사유</th><th></th></tr></thead>
        <tbody>{data.recent.slice(0, 15).map((r) => <tr key={r.id}><td>{r.person_name}</td><td>{r.kind}</td><td>{r.on_date}</td><td>{r.hours}</td><td>{r.reason}</td>
          <td><button onClick={() => confirm('이 기록을 삭제할까요?') && post('삭제 중', { action: 'delete', id: r.id }, '삭제했습니다.')}>삭제</button></td></tr>)}</tbody></table></div></>}
    </section>}
  </>;
}
