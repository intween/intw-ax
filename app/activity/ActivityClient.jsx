'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';

const TYPES = [['all', '전체'], ['download', '내려받기'], ['rfp', '제안서 도구'], ['certificate', '증명서'], ['workbook', '엑셀'], ['proposal', '제안서 초안']];
const PERIODS = [['7', '최근 7일'], ['30', '최근 30일'], ['90', '최근 90일'], ['', '전체 기간']];
const KIND = {
  rfp: ['제안서', 'k-rfp'], certificate: ['증명서', 'k-cert'], workbook: ['엑셀', 'k-xlsx'], proposal: ['PPTX', 'k-pptx'],
};
const kindOf = action => KIND[action.split('.')[0]] ?? ['기타', 'k-etc'];
const dayKey = iso => new Date(iso).toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' });
const dayLabel = key => {
  const today = dayKey(new Date().toISOString()), yesterday = dayKey(new Date(Date.now() - 86_400_000).toISOString());
  if (key === today) return '오늘';
  if (key === yesterday) return '어제';
  return new Date(`${key}T00:00:00+09:00`).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', weekday: 'short' });
};
const time = iso => new Date(iso).toLocaleTimeString('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false });
const ago = iso => {
  const m = Math.round((Date.now() - new Date(iso)) / 60000);
  if (m < 1) return '방금';
  if (m < 60) return `${m}분 전`;
  if (m < 1440) return `${Math.round(m / 60)}시간 전`;
  return `${Math.round(m / 1440)}일 전`;
};

async function fetchActivity(params) {
  const query = new URLSearchParams(Object.entries(params).filter(([, v]) => v != null && v !== ''));
  const response = await fetch(`/api/activity?${query}`, { cache: 'no-store' });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || '활동 기록을 불러오지 못했습니다.');
  return data;
}

function Timeline({ rows, showUser, names }) {
  const groups = useMemo(() => {
    const map = new Map();
    for (const row of rows) { const key = dayKey(row.created_at); if (!map.has(key)) map.set(key, []); map.get(key).push(row); }
    return [...map];
  }, [rows]);
  if (!rows.length) return <p className="act-empty">이 조건에 맞는 활동이 없습니다.</p>;
  return groups.map(([key, items]) => <section key={key} className="act-day" aria-label={dayLabel(key)}>
    <h3>{dayLabel(key)} <small>{items.length}건</small></h3>
    <ol>{items.map(row => {
      const [kind, cls] = kindOf(row.action);
      return <li key={row.id}>
        <time dateTime={row.created_at}>{time(row.created_at)}</time>
        <span className={`act-kind ${cls}`}>{kind}</span>
        <div className="act-what">
          <strong>{row.label}</strong>
          {(row.file_name || showUser) && <small>
            {showUser && <span className="act-who">{names.get(row.user_email) || row.user_email}</span>}
            {row.file_name && <span className="act-file">{row.file_name}</span>}
          </small>}
        </div>
        {row.format && <span className="act-format">{row.format.toUpperCase()}</span>}
      </li>;
    })}</ol>
  </section>);
}

export default function ActivityClient({ owner, initialScope = 'me' }) {
  const [scope, setScope] = useState(initialScope);
  const [user, setUser] = useState('');
  const [type, setType] = useState('all');
  const [days, setDays] = useState('30');
  const [state, setState] = useState({ rows: [], next: null, users: null, loading: true, error: '' });

  const load = useCallback(async (before) => {
    setState(s => ({ ...s, loading: true, error: '' }));
    try {
      const data = await fetchActivity({ scope, user: scope === 'all' ? user : '', type: type === 'all' ? '' : type, days, before });
      setState(s => ({ rows: before ? [...s.rows, ...data.rows] : data.rows, next: data.next, users: data.users ?? s.users, loading: false, error: '' }));
    } catch (error) {
      setState(s => ({ ...s, loading: false, error: error.message }));
    }
  }, [scope, user, type, days]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const url = new URL(window.location.href);
    if (scope === 'all') url.searchParams.set('scope', 'all'); else url.searchParams.delete('scope');
    window.history.replaceState(null, '', url);
  }, [scope]);

  const users = state.users ?? [];
  const names = useMemo(() => new Map(users.map(u => [u.email, u.name || u.email])), [users]);
  const selected = users.find(u => u.email === user);
  const downloads = state.rows.filter(r => r.format).length;
  const people = new Set(state.rows.map(r => r.user_email)).size;

  const filters = <div className="act-filters">
    <div className="act-chips" role="group" aria-label="활동 종류">
      {TYPES.map(([id, label]) => <button key={id} type="button" aria-pressed={type === id} onClick={() => setType(id)}>{label}</button>)}
    </div>
    <label>기간 <select value={days} onChange={e => setDays(e.target.value)}>{PERIODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
  </div>;

  const body = <>
    <div className="act-stats">
      <div><span>표시된 활동</span><strong>{state.rows.length}{state.next ? '+' : ''}</strong></div>
      <div><span>내려받은 파일</span><strong>{downloads}</strong></div>
      {scope === 'all' && !user ? <div><span>활동한 사람</span><strong>{people}</strong></div>
        : <div><span>마지막 활동</span><strong className="act-small">{state.rows[0] ? ago(state.rows[0].created_at) : '-'}</strong></div>}
    </div>
    {filters}
    {state.error && <p className="portal-error" role="alert">{state.error}</p>}
    <Timeline rows={state.rows} showUser={scope === 'all' && !user} names={names} />
    <div className="act-more">
      {state.loading && <span className="muted" role="status">불러오는 중…</span>}
      {!state.loading && state.next && <button type="button" onClick={() => load(state.next)}>더 보기</button>}
    </div>
  </>;

  return <div className="act">
    {owner && <div className="act-tabs" role="tablist" aria-label="보기">
      <button role="tab" aria-selected={scope === 'me'} onClick={() => { setScope('me'); setUser(''); }}>내 활동</button>
      <button role="tab" aria-selected={scope === 'all'} onClick={() => setScope('all')}>전체 사용자</button>
    </div>}
    {scope === 'all' ? <div className="act-split">
      <aside className="act-users" aria-label="사용자">
        <button type="button" aria-pressed={!user} onClick={() => setUser('')}>
          <b>모든 사용자</b><small>{users.length}명 · {users.reduce((s, u) => s + u.count, 0)}건</small></button>
        {users.map(u => <button key={u.email} type="button" aria-pressed={user === u.email} onClick={() => setUser(u.email)}>
          <b>{u.name || u.email.split('@')[0]}</b>
          <small>{u.email}</small>
          <small>{u.count}건 · 내려받기 {u.downloads} · {ago(u.last_at)}</small>
        </button>)}
        {!users.length && !state.loading && <p className="muted">기간 안에 활동한 사용자가 없습니다.</p>}
      </aside>
      <div className="act-main">
        <h2>{selected ? `${selected.name || selected.email}` : '모든 사용자'}{selected && <small> {selected.email}</small>}</h2>
        {body}
      </div>
    </div> : <div className="act-main">{body}</div>}
  </div>;
}
