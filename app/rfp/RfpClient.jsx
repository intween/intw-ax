'use client';
import { useEffect, useRef, useState } from 'react';
import { useWorkspaceSection } from '../../components/WorkspaceShell';
import { PlanTab } from './PlanTab';
import { WorksTab } from './Works';
import { FillAuto } from './FillAuto';

/** 실제 진행률: 업로드 바이트(XHR upload.onprogress) → 서버 처리(응답 대기) → 완료. */
function call(action, body, onState, { blob = false, eta = null } = {}) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/rfp/${action}`);
    if (blob) xhr.responseType = 'blob';
    const isForm = body instanceof FormData;
    if (!isForm) xhr.setRequestHeader('content-type', 'application/json');
    xhr.upload.onprogress = e => e.lengthComputable && onState({ phase: '업로드 중', pct: Math.round((e.loaded / e.total) * 100) });
    xhr.upload.onload = () => onState({ phase: eta ? `서버에서 처리 중 · 예상 약 ${eta}초` : '서버에서 처리 중', pct: null });
    xhr.onerror = () => { onState(null); reject(new Error('네트워크 오류가 발생했습니다.')); };
    xhr.onload = async () => {
      onState(null);
      const ok = xhr.status >= 200 && xhr.status < 300;
      if (blob && ok) return resolve(xhr.response);
      let data; try { data = blob ? JSON.parse(await xhr.response.text()) : JSON.parse(xhr.responseText); } catch { data = null; }
      ok ? resolve(data) : reject(new Error(data?.error?.message || `요청 실패 (${xhr.status})`));
    };
    onState({ phase: '요청 준비 중', pct: 0 });
    xhr.send(isForm ? body : JSON.stringify(body));
  });
}
function download(blobOrB64, name, type) {
  const blob = typeof blobOrB64 === 'string' ? new Blob([Uint8Array.from(atob(blobOrB64), c => c.charCodeAt(0))], { type }) : blobOrB64;
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
/** 진행 막대. 작업이 이어지는 동안 경과 시간을 함께 보인다(예상 시간은 phase 문구에 담는다). */
function Progress({ state }) {
  const active = !!state, [started, setStarted] = useState(0), [now, setNow] = useState(0);
  useEffect(() => {
    if (!active) { setStarted(0); return undefined; }
    const t0 = Date.now(); setStarted(t0); setNow(t0);
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  if (!state) return null;
  const elapsed = started ? Math.max(0, Math.round((now - started) / 1000)) : 0;
  return <div role="status" aria-live="polite"><div className={`rfp-bar ${state.pct == null ? 'indet' : ''}`}><i style={{ width: `${state.pct ?? 35}%` }} /></div><small className="muted">{state.phase}{state.pct != null ? ` ${state.pct}%` : ''}{elapsed >= 2 ? ` · 경과 ${elapsed}초` : ''}</small></div>;
}
function useTask() {
  const [state, setState] = useState(null), [error, setError] = useState(''), [result, setResult] = useState(null);
  const run = async fn => { setError(''); setResult(null); try { setResult(await fn(setState)); } catch (e) { setError(e.message); } finally { setState(null); } };
  return { state, error, result, run, busy: !!state, setResult };
}
function Status({ t }) { return <><Progress state={t.state} />{t.error && <div className="rfp-err" role="alert">{t.error}</div>}</>; }
function useCandidates(enabled) {
  const [state, setState] = useState({ pending: true });
  useEffect(() => {
    if (!enabled || state.data) return;
    const controller = new AbortController();
    fetch('/api/rfp/candidates', { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('조회에 실패했습니다.');
        setState({ data: await response.json() });
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ error: '선택할 자료를 불러오지 못했습니다.' });
      });
    return () => controller.abort();
  }, [enabled, state.data]);
  return state;
}

function Help({ label, children }) {
  return <details className="rfp-help">
    <summary aria-label={`${label} 도움말`}>?</summary>
    <div>{children}</div>
  </details>;
}

/** 선택 목록. board=true면 '후보 | 선택됨' 두 칸에서 끌어 옮기고(선택됨 안에서 순서 바꿈 = 채우는 순서), 아니면 체크 목록.
 *  버튼(추가 →/← 빼기/위·아래)으로도 모두 할 수 있다. 전체 선택·선택 해제는 검색으로 걸러진 항목에만 적용한다. */
function CandidateList({ label, rows, values, setValues, describe, reasons, excluded, board = false, max = 50 }) {
  const [query, setQuery] = useState(''), [drag, setDrag] = useState(null);
  const mime = `application/x-rfp-${label}`; // 목록마다 달라서 다른 목록·조직도 칩이 떨어져도 무시된다
  const normalized = query.trim().toLowerCase();
  const visible = rows.filter(row => describe(row).toLowerCase().includes(normalized));
  const selected = new Set(values), byId = new Map(rows.map(row => [row.id, row]));
  const chosen = values.map(id => byId.get(id)).filter(Boolean);
  const pool = visible.filter(row => !selected.has(row.id));
  const room = Math.max(0, max - values.length);
  const add = (id, at) => {
    if (!byId.has(id) || selected.has(id) || values.length >= max) return;
    const next = [...values]; next.splice(at ?? next.length, 0, id); setValues(next);
  };
  const remove = id => setValues(values.filter(x => x !== id));
  const move = (id, to) => { const rest = values.filter(x => x !== id); rest.splice(Math.max(0, Math.min(rest.length, to)), 0, id); setValues(rest); };
  const selectAll = () => setValues([...values, ...pool.filter(row => !excluded?.[row.id]).slice(0, room).map(row => row.id)]);
  const clearVisible = () => { const hide = new Set(visible.map(row => row.id)); setValues(values.filter(id => !hide.has(id))); };
  const allowed = pool.filter(row => !excluded?.[row.id]).length;
  const drop = (to, at) => event => {
    event.preventDefault();
    const id = drag?.id ?? rows.find(row => String(row.id) === event.dataTransfer.getData(mime))?.id; setDrag(null);
    if (id === undefined || !byId.has(id)) return;
    if (to === 'chosen') (selected.has(id) ? move(id, at ?? values.length) : add(id, at));
    else remove(id);
  };
  const over = event => event.preventDefault();
  const renderItem = (row, mode, index) => {
    const note = excluded?.[row.id];
    return <li key={row.id} className={`rfp-pick${note ? ' rfp-excluded' : ''}${drag?.id === row.id ? ' dragging' : ''}`} draggable
      onDragStart={event => { setDrag({ id: row.id }); event.dataTransfer.setData(mime, String(row.id)); event.dataTransfer.effectAllowed = 'move'; }}
      onDragEnd={() => setDrag(null)} onDragOver={mode === 'chosen' ? over : undefined} onDrop={mode === 'chosen' ? event => { event.stopPropagation(); drop('chosen', index)(event); } : undefined}>
      <span className="rfp-pick-text">{mode === 'chosen' && <b>{index + 1}. </b>}{describe(row)}{note && <em className="rfp-pick-note"> {note}</em>}
        {mode === 'chosen' && reasons?.[row.id] && <small className="muted rfp-why">이유: {reasons[row.id].join(' · ')}</small>}</span>
      <span className="rfp-pick-btns">
        {mode === 'chosen' ? <>
          <button type="button" aria-label={`${describe(row)} 위로`} disabled={index === 0} onClick={() => move(row.id, index - 1)}>▲</button>
          <button type="button" aria-label={`${describe(row)} 아래로`} disabled={index === chosen.length - 1} onClick={() => move(row.id, index + 1)}>▼</button>
          <button type="button" aria-label={`${describe(row)} 빼기`} onClick={() => remove(row.id)}>← 빼기</button></>
          : <button type="button" aria-label={`${describe(row)} 추가`} disabled={values.length >= max} onClick={() => add(row.id)}>추가 →</button>}
      </span>
    </li>;
  };
  const toolbar = <div className="rfp-pick-bar">
    <input type="search" className="rfp-search" placeholder={`${label} 검색`} aria-label={`${label} 검색`} value={query} onChange={e => setQuery(e.target.value)} />
    <div className="rfp-row rfp-tight">
      <button type="button" onClick={selectAll} disabled={!allowed || !room}>전체 선택{normalized ? ' (검색 결과)' : ''}</button>
      <button type="button" onClick={clearVisible} disabled={!visible.some(row => selected.has(row.id))}>선택 해제{normalized ? ' (검색 결과)' : ''}</button>
    </div>
  </div>;
  const count = <legend>{label} · {values.length} / {rows.length}개 선택{normalized ? ` · 검색 결과 ${visible.length}개` : ''}</legend>;
  if (board) return <fieldset className="rfp-candidates rfp-board-box">
    {count}{toolbar}
    <div className="rfp-board2">
      <div onDragOver={over} onDrop={drop('pool')}><h4>후보 <small className="muted">{pool.length}</small></h4>
        <ul className="rfp-picks">{pool.map(row => renderItem(row, 'pool'))}
          {!pool.length && <li className="muted">{normalized ? '검색 결과가 없습니다.' : rows.length ? '모두 선택했습니다.' : '현재 권한으로 선택할 수 있는 자료가 없습니다.'}</li>}</ul></div>
      <div onDragOver={over} onDrop={drop('chosen')}><h4>선택됨 <small className="muted">채우는 순서</small></h4>
        <ul className="rfp-picks">{chosen.map((row, index) => renderItem(row, 'chosen', index))}
          {!chosen.length && <li className="muted">왼쪽에서 끌어 오거나 ‘추가 →’를 누르세요.</li>}</ul></div>
    </div>
  </fieldset>;
  const ordered = [...visible.filter(row => selected.has(row.id)), ...visible.filter(row => !selected.has(row.id))];
  return <fieldset className="rfp-candidates">
    {count}{toolbar}
    {!ordered.length && <p className="muted">{normalized ? '검색 결과가 없습니다.' : '현재 권한으로 선택할 수 있는 자료가 없습니다.'}</p>}
    {ordered.map(row => <div key={row.id} className={excluded?.[row.id] ? 'rfp-excluded' : ''}><label>
      <input type="checkbox" checked={selected.has(row.id)} disabled={values.length >= max && !selected.has(row.id)} onChange={event => {
        setValues(event.target.checked ? [...values, row.id] : values.filter(id => id !== row.id));
      }} /> {describe(row)}{excluded?.[row.id] && <em className="rfp-pick-note"> {excluded[row.id]}</em>}
    </label>{selected.has(row.id) && reasons?.[row.id] && <small className="muted rfp-why">이유: {reasons[row.id].join(' · ')}</small>}</div>)}
  </fieldset>;
}

function FileDrop({ formats, label, file, disabled, select }) {
  const picker = useRef(null), [hover, setHover] = useState(false);
  const [error, setError] = useState('');
  function choose(value) {
    if (!value) return;
    const extension = value.name.split('.').at(-1).toLowerCase();
    if (!formats.includes(extension)) {
      setError(`${formats.map(format => format.toUpperCase()).join(' 또는 ')} 파일을 선택하세요.`);
      return;
    }
    setError('');
    select(value);
  }
  return <div className={`rfp-drop${hover ? ' rfp-drop-over' : ''}`}
    onDragOver={event => { event.preventDefault(); if (!disabled) setHover(true); }}
    onDragLeave={() => setHover(false)}
    onDrop={event => {
      event.preventDefault();
      setHover(false);
      if (!disabled) choose(event.dataTransfer.files[0]);
    }}>
    <input ref={picker} hidden type="file" accept={formats.map(format => `.${format}`).join(',')}
      aria-label={label} onChange={event => { choose(event.target.files[0]); event.target.value = ''; }} disabled={disabled} />
    <button type="button" onClick={() => picker.current.click()} disabled={disabled}>파일 선택</button>
    <span>{file?.name || `${formats.map(format => format.toUpperCase()).join(' · ')} 파일을 여기에 놓으세요.`}</span>
    {error && <p role="alert" className="rfp-err">{error}</p>}
  </div>;
}

function TextTab() {
  // 추출과 비교는 각자 상태를 가진다(한쪽 오류가 다른 카드에 뜨지 않도록). 파일을 고르면 바로 실행한다.
  const x = useTask(), c = useTask(), one = useRef(), a = useRef(), b = useRef();
  const readText = () => x.run(async s => { const f = new FormData(); if (!one.current.files[0]) throw new Error('파일을 선택하세요.'); f.set('file', one.current.files[0]); return { text: await call('text', f, s) }; });
  const compare = () => c.run(async s => { const f = new FormData(); if (!a.current.files[0] || !b.current.files[0]) throw new Error('기존본과 개정본을 모두 선택하세요.'); f.set('before', a.current.files[0]); f.set('after', b.current.files[0]); return { cmp: await call('compare', f, s) }; });
  const autoCompare = () => { if (a.current.files[0] && b.current.files[0] && !c.busy) compare(); };
  const pdf = () => c.run(async s => { download(await call('compare-pdf', c.result.cmp, s, { blob: true }), '제안요청서_개정비교.pdf'); return c.result; });
  const r = x.result, k = c.result;
  return <><section className="rfp-card"><h2>본문 추출 (HWP · HWPX · PDF)</h2><p className="muted">파일을 고르면 바로 본문을 읽습니다. HWP 5의 본문과 텍스트 PDF를 읽으며, 보호된 HWP와 스캔 PDF는 열 수 없습니다.</p><div className="rfp-row"><input ref={one} type="file" accept=".hwp,.hwpx,.pdf" aria-label="본문 추출 파일" onChange={() => one.current.files[0] && readText()} /><button onClick={readText} disabled={x.busy}>다시 추출</button></div>
    <Status t={x} />
    {r?.text && <><p>{r.text.kind.toUpperCase()} · {r.text.chars.toLocaleString()}자{r.text.truncated ? ' (앞부분만 표시)' : ''}</p><textarea readOnly value={r.text.text} /></>}</section>
    <section className="rfp-card"><h2>개정 비교</h2><p className="muted">기존본과 개정본을 모두 고르면 자동으로 비교합니다.</p><div className="rfp-row"><label>기존본 <input ref={a} type="file" accept=".hwp,.hwpx,.pdf" onChange={autoCompare} /></label><label>개정본 <input ref={b} type="file" accept=".hwp,.hwpx,.pdf" onChange={autoCompare} /></label><button className="primary" onClick={compare} disabled={c.busy}>다시 비교</button></div>
    <Status t={c} />
    {k?.cmp && <><p>변경률 <strong>{k.cmp.change}%</strong> · 추가 {k.cmp.added}줄 · 삭제 {k.cmp.removed}줄</p><div className="rfp-grid"><div><h3>추가</h3><ol>{k.cmp.newLines.map((l, i) => <li key={i}>{l}</li>)}</ol></div><div><h3>삭제</h3><ol>{k.cmp.oldLines.map((l, i) => <li key={i}>{l}</li>)}</ol></div></div><button onClick={pdf} disabled={c.busy}>비교 PDF 내려받기</button></>}</section></>;
}

function DocsTab() {
  const t = useTask();
  const [items, setItems] = useState([{ name: '', org: '', expiryDate: '', note: '' }]);
  const go = () => t.run((progress) => call('documents', { items: items.filter((item) => item.name.trim()) }, progress));
  const labels = { expired: '만료', imminent: '임박', normal: '정상', none: '기한 없음' };
  const fields = [['name', '서류명'], ['org', '발급기관'], ['expiryDate', '만료일'], ['note', '비고']];
  return <section className="rfp-card">
    <h2>입찰행정서류 유효기간</h2>
    <div className="table-wrap"><table>
      <thead><tr>{fields.map(([key, label]) => <th key={key} scope="col">{label}</th>)}<th scope="col">관리</th></tr></thead>
      <tbody>{items.map((item, index) => <tr key={index}>
        {fields.map(([key, label]) => <td key={key}><input aria-label={`${index + 1}행 ${label}`} type={key === 'expiryDate' ? 'date' : 'text'}
          value={item[key]} onChange={(event) => setItems(items.map((row, i) => i === index ? { ...row, [key]: event.target.value } : row))} /></td>)}
        <td><button disabled={items.length === 1} onClick={() => setItems(items.filter((_, i) => i !== index))}>삭제</button></td>
      </tr>)}</tbody>
    </table></div>
    <div className="rfp-row">
      <button onClick={() => setItems([...items, { name: '', org: '', expiryDate: '', note: '' }])}>서류 추가</button>
      <button className="primary" onClick={go} disabled={t.busy || !items.some((item) => item.name.trim())}>유효기간 확인</button>
    </div>
    <Status t={t} />
    {t.result && <table><thead><tr><th>서류</th><th>발급기관</th><th>만료일</th><th>D-day</th><th>상태</th></tr></thead>
      <tbody>{t.result.items.map((item, index) => <tr key={index}><td>{item.name}</td><td>{item.org}</td>
        <td>{item.expiryDate || '—'}</td><td>{item.dday ?? '—'}</td><td>{labels[item.status]}</td></tr>)}</tbody></table>}
  </section>;
}

function RecTab() {
  const t = useTask(), [body, setBody] = useState(''), [title, setTitle] = useState('');
  const go = () => t.run(async (progress) => {
    const rec = await call('recommend', { name: title, body }, progress);
    const org = body.trim() ? await call('org', { text: body }, progress) : null;
    return { rec, org };
  });
  const r = t.result;
  return <section className="rfp-card"><h2>실적·인력·조직도 추천</h2><p className="muted">외부 AI는 승인 전이라 꺼져 있고 규칙 기반 초안을 제공합니다. 근거 없는 자격은 추정하지 않으며 담당자가 확인해야 합니다.</p>
    <label>공고/사업명<input style={{ width: '100%' }} value={title} onChange={e => setTitle(e.target.value)} /></label><label>RFP 본문<textarea value={body} onChange={e => setBody(e.target.value)} /></label>
    <div className="rfp-row"><button className="primary" onClick={go} disabled={t.busy || (!title.trim() && !body.trim())}>추천 받기</button></div><Status t={t} />
    {r && <><p>판정 분야: <strong>{r.rec.field.field || '없음'}</strong>{r.rec.requirement && <> · 요구 경력 {r.rec.requirement.years}년 이상</>}</p>
      <h3>유사 실적</h3><table><tbody>{r.rec.matches.map(m => <tr key={m.id ?? m.taskName}><td>{m.taskName}</td><td>{m.scorePct}점</td><td>{m.hits.join(', ')}{m.sameOrg ? ' · 같은 발주처' : ''}</td></tr>)}</tbody></table>{!r.rec.matches.length && <p className="muted">유사한 실적이 없습니다.</p>}
      <h3>참여인력(경력순)</h3><table><tbody>{r.rec.people.map(p => <tr key={p.id ?? p.name}><td>{p.name}</td><td>{p.careerVerified === false && p.career ? `재직기간 ${p.career}` : p.career || '경력 미확인'}</td><td>{p.meets ? '요건 충족' : '요건 확인 필요'}</td></tr>)}</tbody></table>
      {r.org && <><h3>조직도 초안 · 규칙 기반</h3><ul>{r.org.roles.map(x => <li key={x.name}><strong>{x.role}</strong> {x.name}{x.reportsTo ? ` → ${x.reportsTo}` : ''} <small className="muted">{x.reason}</small></li>)}{r.org.notes.map(n => <li key={n}>{n}</li>)}</ul></>}</>}</section>;
}

const TABS = [['text', '제안요청서 읽기·개정 비교'], ['fill', '서식 채우기 (HWP 변환 포함)'], ['plan', '세부계획안 작성'], ['works', '작업함 (팀 공유)'], ['rec', '인력·실적 추천'], ['docs', '제출서류 유효기간']];
export { call, download, FileDrop, CandidateList, Help, useTask, Status, Progress, useCandidates };
export default function RfpClient({ canManage, initialTool }) {
  const [section, setTab] = useWorkspaceSection('tool', 'fill', initialTool);
  const tabs = canManage ? TABS : TABS.filter(([id]) => id !== 'docs');
  const tab = tabs.some(([id]) => id === section) ? section : 'fill';
  // 탭을 옮겨도 작업 중인 화면이 사라지지 않게 한 번 연 탭은 숨겨 둔 채 유지한다.
  const [opened, setOpened] = useState(() => new Set([tab]));
  useEffect(() => { setOpened(set => (set.has(tab) ? set : new Set([...set, tab]))); }, [tab]);
  // 탭 사이 이어 쓰기: 만든(연) 파일을 다시 올리지 않고 다음 탭의 칸에 바로 넣는다.
  const [handoff, setHandoff] = useState(null);
  const onContinue = (tool, slot, file) => { if (file) setHandoff({ tool, slot, file, at: Date.now() }); setTab(tool); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  const panes = {
    text: () => <TextTab />,
    fill: () => <FillAuto canManage={canManage} handoff={handoff} onContinue={onContinue} />,
    plan: () => <PlanTab handoff={handoff} onContinue={onContinue} />,
    works: () => <WorksTab onContinue={onContinue} />,
    rec: () => <RecTab />,
    docs: () => <DocsTab />,
  };
  return <div className="rfp ax-inner">
    <div className="rfp-tabs" role="tablist" aria-label="제안서 도구">{tabs.map(([id, label]) => <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}</button>)}</div>
    {tabs.filter(([id]) => opened.has(id) || id === tab).map(([id]) => <div key={id} hidden={id !== tab}>{panes[id]()}</div>)}</div>;
}
