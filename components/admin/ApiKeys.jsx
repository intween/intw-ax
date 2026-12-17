'use client';

import { useCallback, useEffect, useState } from 'react';
import { KEY_FIELDS } from '../../lib/feedback.mjs';

const when = value => value ? new Date(value).toLocaleString('ko-KR', { year: '2-digit', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
const ACTION = { set: '저장', clear: '삭제', check_ok: '연결 확인 성공', check_fail: '연결 확인 실패' };

function KeyRow({ field, state, onSaved }) {
  const [value, setValue] = useState(''), [editing, setEditing] = useState(false), [busy, setBusy] = useState(false), [msg, setMsg] = useState(null);
  const current = state?.secret ? '' : state?.display || '';
  async function save(next) {
    const v = (next ?? value).trim();
    if (!v) return;
    setBusy(true); setMsg(null);
    try {
      const res = await fetch('/api/admin/keys', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: field.name, value: v }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || '저장하지 못했습니다.');
      setValue(''); setEditing(false); setMsg({ ok: true, text: '저장했어요.' }); onSaved();
    } catch (e) { setMsg({ ok: false, text: e.message }); } finally { setBusy(false); }
  }
  async function clear() {
    if (!confirm(`${field.label}을(를) 지울까요?`)) return;
    setBusy(true); setMsg(null);
    try {
      const res = await fetch('/api/admin/keys?name=' + field.name, { method: 'DELETE' });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || '지우지 못했습니다.');
      onSaved();
    } catch (e) { setMsg({ ok: false, text: e.message }); } finally { setBusy(false); }
  }
  const set = !!state?.is_set;
  return <div className={`il-key${field.secret ? ' is-secret' : ''}`}>
    <div className="il-key-main">
      <div className="il-key-name"><strong>{field.label}</strong>
        {field.secret && <span className={`il-pill ${set ? 'green' : 'amber'}`}>{set ? '등록됨' : '미등록'}</span>}
        {set && state.last_check_at && <span className={`il-pill ${state.last_check_ok ? 'green' : 'red'}`}>{state.last_check_ok ? '연결 정상' : '연결 실패'}</span>}
      </div>
      <p className="muted">{field.help}</p>
      {field.secret && set && <p className="il-key-meta">
        <code>••••••••{state.last4}</code><span>지문 {state.fingerprint}</span><span>{state.set_by_name} · {when(state.set_at)}</span>
        {state.last_used_at && <span>마지막 사용 {when(state.last_used_at)}</span>}
      </p>}
      {state?.last_error && <p className="il-key-error">{state.last_error}</p>}
      {msg && <p className={msg.ok ? 'ok' : 'bad'} role="status">{msg.text}</p>}
    </div>
    <div className="il-key-edit">
      {field.options ? <select value={current} disabled={busy} onChange={event => save(event.target.value)} aria-label={field.label}>
        {!field.options.includes(current) && current && <option value={current}>{current}</option>}
        {field.options.map(option => <option key={option} value={option}>{field.optionLabels?.[option] || option}</option>)}
      </select>
      : field.secret && set && !editing ? <div className="il-key-btns">
        <button type="button" onClick={() => setEditing(true)} disabled={busy}>바꾸기</button>
        <button type="button" className="danger" onClick={clear} disabled={busy}>지우기</button>
      </div>
      : <form className="il-key-form" onSubmit={event => { event.preventDefault(); save(); }}>
        <input type={field.secret ? 'password' : 'text'} autoComplete="off" spellCheck={false} name={`intlas-${field.name}`}
          placeholder={field.secret ? field.placeholder : current || field.placeholder} value={value} onChange={event => setValue(event.target.value)} aria-label={field.label} />
        <button className="primary" disabled={busy || !value.trim()}>{busy ? '저장 중…' : '저장'}</button>
        {editing && <button type="button" onClick={() => { setEditing(false); setValue(''); }}>취소</button>}
      </form>}
    </div>
  </div>;
}

/** 관리자 > 연동 키(Owner 전용). 값은 DB Vault에 암호화 저장되고, 저장한 뒤에는 누구도 다시 볼 수 없다. */
export default function ApiKeys() {
  const [data, setData] = useState(null), [error, setError] = useState(''), [check, setCheck] = useState(null), [checking, setChecking] = useState(false);
  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/keys', { cache: 'no-store' });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error);
      setData(body); setError('');
    } catch (e) { setError(e.message || '불러오지 못했습니다.'); }
  }, []);
  useEffect(() => { load(); }, [load]);
  async function runCheck() {
    setChecking(true); setCheck(null);
    try {
      const res = await fetch('/api/admin/keys', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'check' }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error);
      setCheck(body.result || {}); load();
    } catch (e) { setCheck({ error: { ok: false, message: e.message || '확인하지 못했습니다.' } }); } finally { setChecking(false); }
  }
  const byName = Object.fromEntries((data?.keys || []).map(key => [key.name, key]));
  const ready = byName.anthropic_api_key?.is_set;

  return <div className="il-keys">
    <section className="il-keys-flow" aria-label="동작 순서">
      <ol>
        <li><b>직원</b>이 의견 보내기에서 <span className="il-pill red">Urgent</span>를 체크해 보냄</li>
        <li><b>Claude</b>가 그 화면의 소스를 읽고 수정안을 만듦</li>
        <li><b>GitHub</b>에 초안 PR로 올라감(자동 병합·배포·DB 적용 없음)</li>
        <li><b>관리자</b>가 의견함에서 확인하고 PR을 병합하면 배포</li>
      </ol>
      <div className="il-keys-state">
        <span className={`il-pill ${ready ? 'green' : 'amber'}`}>{ready ? '자동 개선 켜짐' : 'Anthropic 키를 넣으면 켜져요'}</span>
        <button type="button" onClick={runCheck} disabled={checking || !data}>{checking ? '확인 중…' : '연결 확인'}</button>
      </div>
      {check && <ul className="il-keys-check">{Object.entries(check).map(([name, item]) =>
        <li key={name} className={item.ok ? 'ok' : 'bad'}>{KEY_FIELDS.find(field => field.name === name)?.label || '확인'} — {item.message}</li>)}</ul>}
    </section>
    {error && <p className="bad" role="alert">{error}</p>}
    {!data && !error && <p className="muted">불러오는 중…</p>}
    {data && <>
      <h2 className="il-keys-h">비밀 키 <small>저장 후에는 누구도 값을 다시 볼 수 없어요(마지막 4자리·지문만 표시)</small></h2>
      <div className="il-keys-list">{KEY_FIELDS.filter(field => field.secret).map(field => <KeyRow key={field.name} field={field} state={byName[field.name]} onSaved={load} />)}</div>
      <h2 className="il-keys-h">설정 <small>기본값이 들어가 있어요. 필요할 때만 바꾸세요</small></h2>
      <div className="il-keys-list">{KEY_FIELDS.filter(field => !field.secret).map(field => <KeyRow key={field.name} field={field} state={byName[field.name]} onSaved={load} />)}</div>
      {data.events?.length > 0 && <details className="il-keys-log"><summary>변경 기록 {data.events.length}건</summary>
        <ul>{data.events.map((event, index) => <li key={index}><time>{when(event.created_at)}</time>
          <span>{KEY_FIELDS.find(field => field.name === event.name)?.label || event.name}</span><span>{ACTION[event.action] || event.action}</span>
          <span className="muted">{event.actor_name || ''}{event.fingerprint ? ` · ${event.fingerprint}` : ''}</span></li>)}</ul></details>}
    </>}
  </div>;
}
