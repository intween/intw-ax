'use client';
import { useCallback, useEffect, useState } from 'react';
import { download, Help } from './RfpClient';

/**
 * 내 작업함. 제안서 도구에서 연 제안요청서(HWPX 변환본)·채운 서식·세부계획안을 비공개 저장소에 두고,
 * 다른 탭에서 한 번 클릭으로 이어 쓴다. 파일은 서명된 주소로 브라우저가 바로 올리고 받는다.
 */
export const WORK_LABEL = { rfp: '제안요청서', form: '채운 서식', plan: '세부계획안' };
const CHANGED = 'p2-works-changed';
const mb = size => `${(size / 1024 / 1024).toFixed(1)}MB`;
export const when = iso => new Date(iso).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

async function postJson(body) {
  const response = await fetch('/api/works', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.error || `요청 실패 (${response.status})`);
  return data;
}
const typeOf = name => (/\.pdf$/i.test(name) ? 'application/pdf' : /\.hwpx$/i.test(name) ? 'application/hwp+zip' : 'application/x-hwp');

/** 작업함에 저장한다. data는 Blob·File·Uint8Array. 저장된 항목을 돌려준다. */
export async function saveWork({ kind, data, name, note }) {
  const blob = data instanceof Blob ? data : new Blob([data], { type: typeOf(name) });
  const slot = await postJson({ op: 'upload', kind, name, size: blob.size });
  const put = await fetch(slot.url, { method: 'PUT', headers: { 'content-type': blob.type || typeOf(name), 'x-upsert': 'false' }, body: blob });
  if (!put.ok) throw new Error(`작업함에 올리지 못했습니다 (${put.status}).`);
  const item = await postJson({ op: 'commit', id: slot.id, kind, name, size: blob.size, note });
  window.dispatchEvent(new Event(CHANGED));
  return item;
}

/** 작업함 파일을 File로 연다. 이미 작업함에 있는 파일이라 origin을 붙여 다시 저장하지 않게 한다. */
export async function loadWork(id) {
  const { url, name } = await postJson({ op: 'url', id });
  const response = await fetch(url);
  if (!response.ok) throw new Error('작업함 파일을 받지 못했습니다.');
  const blob = await response.blob();
  return Object.assign(new File([blob], name, { type: blob.type || typeOf(name) }), { origin: 'work' });
}

/** 작업함 목록. 저장·삭제가 일어나면 열린 모든 목록이 다시 읽는다. */
export function useWorks(kinds, scope = 'all') {
  const [state, setState] = useState({ items: null, canDeleteAll: false, error: '' });
  const load = useCallback(() => fetch(`/api/works?kind=${kinds}&scope=${scope}`, { cache: 'no-store' })
    .then(async r => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || '작업함을 읽지 못했습니다.'); setState({ items: d.items, canDeleteAll: !!d.canDeleteAll, error: '' }); })
    .catch(e => setState(s => ({ ...s, items: s.items ?? [], error: e.message }))), [kinds, scope]);
  useEffect(() => { load(); window.addEventListener(CHANGED, load); return () => window.removeEventListener(CHANGED, load); }, [load]);
  return { ...state, reload: load };
}

/** 저장 상태 한 줄(“작업함에 저장 중… / 저장됨”). 저장 실패는 이미 내려받은 결과를 막지 않는다. */
export function useSaver() {
  const [state, setState] = useState(null);
  const save = async args => {
    setState({ phase: 'saving' });
    try { const item = await saveWork(args); setState({ phase: 'saved', item }); return item; } catch (e) { setState({ phase: 'error', error: e.message }); return null; }
  };
  const view = !state ? null : state.phase === 'saving' ? <span className="muted" role="status">작업함에 저장 중…</span>
    : state.phase === 'saved' ? <span className="rfp-saved" role="status">✓ 작업함(팀 공유)에 저장됨 · {when(state.item.createdAt)}</span>
      : <span className="rfp-err" role="alert">작업함 저장 실패: {state.error} (파일은 내려받았습니다)</span>;
  return { save, view, saved: state?.item || null };
}

/** 각 입력칸 위의 “내 작업함” 칩. 최근 것 몇 개를 보여 주고 클릭하면 바로 불러온다. */
export function WorkBar({ kinds, disabled, onPick, limit = 5 }) {
  const { items, error } = useWorks(kinds);
  const [busy, setBusy] = useState(''), [failed, setFailed] = useState('');
  if (!items?.length && !error) return null;
  async function pick(item) {
    setBusy(item.id); setFailed('');
    try { onPick(await loadWork(item.id), item); } catch (e) { setFailed(e.message); } finally { setBusy(''); }
  }
  return <div className="rfp-samples rfp-works">
    <span className="muted">작업함</span>
    {items?.slice(0, limit).map(item => <span key={item.id} className="rfp-chip rfp-chip-work">
      <button type="button" disabled={disabled || !!busy} onClick={() => pick(item)} title={`${WORK_LABEL[item.kind]} · ${item.name} · ${mb(item.size)} · ${when(item.createdAt)} · ${item.by}${item.note ? ` · ${item.note}` : ''}`}>
        {busy === item.id ? '불러오는 중…' : <><b>{WORK_LABEL[item.kind]}</b> {item.name} <small>{when(item.createdAt)}{item.mine ? '' : ` · ${item.by}`}</small></>}
      </button>
    </span>)}
    {(error || failed) && <span className="rfp-err" role="alert">{failed || error}</span>}
  </div>;
}

/** 이어서 할 수 있는 일(종류별). [대상 탭, 칸, 버튼 글]. */
const NEXT = {
  rfp: [['fill', 'template', '서식 채우기'], ['plan', 'rfp', '세부계획안 작성(제안요청서로)']],
  form: [['fill', 'template', '서식 채우기에서 다시 열기']],
  plan: [['plan', 'template', '세부계획안 다시 고쳐 쓰기']],
};

/** 작업함 탭(팀 공유): 만든 시각·만든 사람·메모와 함께 보이고, 내려받기·이어서 작업·삭제(만든 사람·Owner)를 한다. */
export function WorksTab({ onContinue }) {
  const [scope, setScope] = useState('all'), [kind, setKind] = useState('');
  const { items, canDeleteAll, error, reload } = useWorks(kind || 'rfp,form,plan', scope);
  const [busy, setBusy] = useState(''), [failed, setFailed] = useState('');
  async function act(item, fn) {
    setBusy(item.id); setFailed('');
    try { await fn(); } catch (e) { setFailed(e.message); } finally { setBusy(''); }
  }
  const open = (item, next) => act(item, async () => onContinue(next[0], next[1], await loadWork(item.id)));
  const save = item => act(item, async () => { const file = await loadWork(item.id); download(file, item.name); });
  const remove = item => {
    if (!window.confirm(`작업함에서 '${item.name}'을(를) 지울까요? 저장소의 파일도 함께 지워지고 되돌릴 수 없습니다.`)) return;
    act(item, async () => { await postJson({ op: 'remove', id: item.id }); reload(); window.dispatchEvent(new Event(CHANGED)); });
  };
  return <section className="rfp-card">
    <div className="rfp-heading"><h2>작업함 · 팀 공유</h2><Help label="작업함">
      <p>서식 채우기에서 연 제안요청서(HWPX 변환본), 채운 서식, 만든 세부계획안이 자동으로 여기 저장됩니다. 다시 올릴 필요 없이 ‘이어서’ 버튼이나 각 입력칸의 ‘작업함’ 칩으로 다음 작업에 바로 씁니다. 비공개 저장소에 있고 로그인한 팀 구성원 모두가 보고 이어 쓸 수 있습니다(채운 서식에는 인력 정보가 들어 있습니다). 지우기는 만든 사람{canDeleteAll ? '과 Owner' : ''}만 할 수 있습니다. 50MB까지.</p>
    </Help></div>
    <div className="rfp-row">
      <select aria-label="종류" value={kind} onChange={e => setKind(e.target.value)}>
        <option value="">전체 종류</option>{Object.entries(WORK_LABEL).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>
      {<div className="rfp-row" role="radiogroup" aria-label="보는 범위">
        {[['all', '팀 전체'], ['me', '내 것']].map(([id, label]) => <label key={id}><input type="radio" name="works-scope" checked={scope === id} onChange={() => setScope(id)} /> {label}</label>)}
      </div>}
      <button type="button" onClick={reload}>새로고침</button>
    </div>
    {(error || failed) && <p className="rfp-err" role="alert">{failed || error}</p>}
    {items === null && <p className="muted">불러오는 중…</p>}
    {items && !items.length && <p className="muted">아직 저장된 작업이 없습니다. 서식 채우기에서 문서를 열거나 세부계획안을 만들면 자동으로 쌓입니다.</p>}
    {!!items?.length && <div className="table-wrap"><table>
      <thead><tr><th>종류</th><th>파일</th><th>만든 시각</th><th>만든 사람</th><th>이어서 작업</th><th>관리</th></tr></thead>
      <tbody>{items.map(item => <tr key={item.id}>
        <td><span className={`rfp-tag work-${item.kind}`}>{WORK_LABEL[item.kind]}</span></td>
        <td><div>{item.name}</div><small className="muted">{mb(item.size)}{item.note ? ` · ${item.note}` : ''}</small></td>
        <td>{when(item.createdAt)}</td>
        <td>{item.by}{item.mine ? ' (나)' : ''}</td>
        <td><div className="rfp-row rfp-tight">{NEXT[item.kind].map(next => <button key={next.join()} type="button" className="primary" disabled={!!busy} onClick={() => open(item, next)}>{busy === item.id ? '여는 중…' : `→ ${next[2]}`}</button>)}</div></td>
        <td><div className="rfp-row rfp-tight">
          <button type="button" disabled={!!busy} onClick={() => save(item)}>내려받기</button>
          {(item.mine || canDeleteAll) && <button type="button" disabled={!!busy} onClick={() => remove(item)} aria-label={`${item.name} 삭제`}>삭제</button>}
        </div></td>
      </tr>)}</tbody>
    </table></div>}
  </section>;
}
