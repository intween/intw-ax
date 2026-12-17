'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Icon from '../Icon';
import { AUTO_STATUS, FEEDBACK_STATUS, KIND_LABEL, autoBusy, autoStatus } from '../../lib/feedback.mjs';

const when = value => value ? new Date(value).toLocaleString('ko-KR', { year: '2-digit', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
const FILTERS = [
  ['all', '전체', () => true],
  ['new', '새 의견', row => row.status === 'new'],
  ['urgent', 'Urgent', row => row.urgent],
  ['fixed', '수정안 있음', row => ['proposed', 'pr_open', 'applied'].includes(row.claude_status)],
  ['done', '처리 완료', row => row.status === 'done'],
];

/** 관리자 > 의견함: 모든 의견, 긴급 여부, Claude 수정 상태(PR·반영)를 한곳에서. */
export default function FeedbackAdmin() {
  const [rows, setRows] = useState(null), [error, setError] = useState(''), [filter, setFilter] = useState('all');
  const [open, setOpen] = useState({}), [busy, setBusy] = useState(''), [zoom, setZoom] = useState(''), [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/feedback?scope=all', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setRows(data.rows); setError('');
    } catch (e) { setError(e.message || '불러오지 못했습니다.'); }
  }, []);
  useEffect(() => { load(); }, [load]);
  const working = (rows || []).some(row => autoBusy(autoStatus(row)));
  useEffect(() => { if (!working) return undefined; const timer = setInterval(load, 7000); return () => clearInterval(timer); }, [working, load]);

  const counts = useMemo(() => Object.fromEntries(FILTERS.map(([key, , test]) => [key, (rows || []).filter(test).length])), [rows]);
  const shown = (rows || []).filter(FILTERS.find(([key]) => key === filter)[2]);

  async function act(id, label, run) {
    setBusy(id + label); setNotice('');
    try { await run(); await load(); } catch (e) { setNotice(e.message || '처리하지 못했습니다.'); } finally { setBusy(''); }
  }
  const call = async (url, init) => {
    const res = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json' } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error);
    return data;
  };
  const setStatus = (row, status) => act(row.id, 'status', () => call('/api/feedback', { method: 'PATCH', body: JSON.stringify({ id: row.id, status }) }));
  const saveNote = (row, admin_note) => act(row.id, 'note', () => call('/api/feedback', { method: 'PATCH', body: JSON.stringify({ id: row.id, admin_note }) }));
  const rerun = row => act(row.id, 'run', async () => {
    const { state } = await call('/api/feedback/run', { method: 'POST', body: JSON.stringify({ id: row.id }) });
    setNotice({ started: 'Claude에게 맡겼어요. 1~2분 뒤 결과가 보여요.', busy: '이미 분석 중이에요.', no_key: '관리자 > 연동 키에서 Anthropic API 키를 먼저 등록해 주세요.' }[state] || '맡기지 못했어요.');
  });
  const applied = row => act(row.id, 'applied', () => call('/api/feedback/applied', { method: 'POST', body: JSON.stringify({ id: row.id }) }));
  const remove = row => { if (confirm('이 의견을 지울까요? 되돌릴 수 없어요.')) act(row.id, 'delete', () => call('/api/feedback?id=' + encodeURIComponent(row.id), { method: 'DELETE' })); };

  return <div className="il-fbadmin">
    <div className="il-fbadmin-stats">
      {FILTERS.map(([key, label]) => <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}>
        <span>{label}</span><strong>{rows ? counts[key] : '–'}</strong></button>)}
      <button type="button" className="il-fbadmin-refresh" onClick={load} aria-label="새로 고침"><Icon name="clock" />새로 고침</button>
    </div>
    {notice && <p className="il-fbadmin-notice" role="status">{notice}</p>}
    {error && <p className="bad" role="alert">{error}</p>}
    {!rows && !error && <p className="muted">불러오는 중…</p>}
    {rows && !shown.length && <div className="il-empty">이 조건의 의견이 없어요.</div>}
    <ul className="il-fbadmin-list">{shown.map(row => {
      const code = autoStatus(row), auto = AUTO_STATUS[code] || AUTO_STATUS.none, expanded = !!open[row.id];
      const pending = name => busy === row.id + name;
      return <li key={row.id} className={`il-fbcard${row.urgent ? ' is-urgent' : ''}${row.status === 'done' ? ' is-done' : ''}`}>
        <div className="il-fbcard-top">
          <div className="il-fbcard-tags">
            {row.urgent && <span className="il-pill red">Urgent</span>}
            <span className="il-pill">{KIND_LABEL[row.kind] || row.kind}</span>
            <strong>{row.author_name || '이름 없음'}</strong>
            <time dateTime={row.created_at}>{when(row.created_at)}</time>
          </div>
          <select aria-label="처리 상태" value={row.status} disabled={pending('status')} onChange={event => setStatus(row, event.target.value)}
            className={`il-fbcard-status s-${row.status}`}>
            {FEEDBACK_STATUS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
        {row.page && <a className="il-fbcard-page" href={row.page.split(' ')[0]} target="_blank" rel="noopener">{row.page}</a>}
        <p className="il-fbcard-msg">{row.message}</p>
        {row.screenshot_url && <button type="button" className="il-fbcard-shot" onClick={() => setZoom(row.screenshot_url)} aria-label="캡처 크게 보기"><img src={row.screenshot_url} alt="화면 캡처" /></button>}

        {(row.urgent || code !== 'none') && <div className={`il-fbai tone-${auto.tone || 'plain'}`}>
          <div className="il-fbai-head">
            <span className="il-fbai-label">{autoBusy(code) && <i aria-hidden="true" />}Claude · {auto.label}</span>
            {row.claude_model && <small>{row.claude_model}{row.claude_attempts > 1 ? ` · ${row.claude_attempts}회차` : ''}</small>}
            <span className="il-fbai-actions">
              {row.pr_url && <a className="il-btn-sm primary-sm" href={row.pr_url} target="_blank" rel="noopener">PR 열기</a>}
              {(row.claude_summary || row.claude_patch) && <button type="button" className="il-btn-sm" onClick={() => setOpen({ ...open, [row.id]: !expanded })}>{expanded ? '접기' : '수정안 보기'}</button>}
              {['proposed', 'pr_open'].includes(code) && <button type="button" className="il-btn-sm" disabled={pending('applied')} onClick={() => applied(row)}>반영됨으로 표시</button>}
              {!autoBusy(code) && code !== 'applied' && <button type="button" className="il-btn-sm" disabled={pending('run')} onClick={() => rerun(row)}>{code === 'none' ? 'Claude에 맡기기' : '다시 맡기기'}</button>}
            </span>
          </div>
          {row.claude_error && <p className="il-fbai-error">{row.claude_error}</p>}
          {expanded && row.claude_summary && <div className="il-fbai-summary">{row.claude_summary}</div>}
          {expanded && row.claude_patch && <pre className="il-fbai-patch">{row.claude_patch}</pre>}
        </div>}
        {!row.urgent && code === 'none' && <div className="il-fbcard-run"><button type="button" className="il-btn-sm" disabled={pending('run')} onClick={() => rerun(row)}>Claude에 맡기기</button></div>}

        <div className="il-fbcard-foot">
          <input defaultValue={row.admin_note || ''} placeholder="관리자 메모(직원에게는 안 보여요)" maxLength={1000}
            onBlur={event => { if ((event.target.value.trim() || null) !== (row.admin_note || null)) saveNote(row, event.target.value); }} />
          <span className="muted">{row.author_email}</span>
          <button type="button" className="il-btn-sm danger" disabled={pending('delete')} onClick={() => remove(row)}>삭제</button>
        </div>
      </li>;
    })}</ul>
    {zoom && <div className="il-fb-zoom" role="dialog" aria-label="캡처 크게 보기" onClick={() => setZoom('')}><img src={zoom} alt="화면 캡처" /></div>}
  </div>;
}
