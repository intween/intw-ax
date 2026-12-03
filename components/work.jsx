'use client';
import { useCallback, useState } from 'react';

export async function workApi(area, { query, body } = {}) {
  const qs = query ? `?${new URLSearchParams(Object.entries(query).filter(([, v]) => v !== '' && v != null))}` : '';
  const response = await fetch(`/api/work/${area}${qs}`, body
    ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store' } : { cache: 'no-store' });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(result.error || '요청을 처리하지 못했습니다.'), { status: response.status });
  return result;
}

export function useWork() {
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState(null);
  const run = useCallback(async (label, action, success) => {
    setBusy(label); setMessage(null);
    try { const out = await action(); if (success) setMessage({ text: success }); return out; }
    catch (error) { setMessage({ text: error.message, error: true }); return undefined; }
    finally { setBusy(''); }
  }, []);
  return { busy, message, setMessage, run };
}

export function Feedback({ busy, message }) {
  return <>
    {busy && <div className="portal-progress" role="status"><progress aria-label={busy} /><span>{busy}</span></div>}
    {message && <p className={message.error ? 'portal-error' : 'portal-success'} role={message.error ? 'alert' : 'status'}>{message.text}</p>}
  </>;
}

export function Help({ label, children }) {
  return <details className="ax-help"><summary aria-label={`${label} 도움말`}>?</summary><div>{children}</div></details>;
}

export function SetupNotice({ title, children }) {
  return <div className="ax-setup" role="note"><strong>연결 설정 필요 · {title}</strong><div>{children}</div></div>;
}

export function DropZone({ accept, label, disabled, onFiles, multiple = false, hint }) {
  const [over, setOver] = useState(false);
  const exts = accept.split(',').map((e) => e.trim().toLowerCase());
  const take = (list) => {
    const files = [...list].filter((f) => exts.some((e) => f.name.toLowerCase().endsWith(e) || f.type === e));
    if (files.length) onFiles(multiple ? files : files.slice(0, 1));
  };
  return <label className={`ax-drop${over ? ' over' : ''}`}
    onDragOver={(e) => { e.preventDefault(); if (!disabled) setOver(true); }} onDragLeave={() => setOver(false)}
    onDrop={(e) => { e.preventDefault(); setOver(false); if (!disabled) take(e.dataTransfer.files); }}>
    <input type="file" hidden accept={accept} multiple={multiple} disabled={disabled} aria-label={label} onChange={(e) => { take(e.target.files); e.target.value = ''; }} />
    <strong>{label}</strong><div className="muted">{hint ?? '여기에 끌어다 놓거나 눌러서 선택하세요.'}</div>
  </label>;
}

export function Pager({ page, more, busy, change }) {
  if (!page && !more) return null;
  return <div className="portal-actions portal-pages"><button disabled={busy || page === 0} onClick={() => change(page - 1)}>이전</button>
    <span>{page + 1}쪽</span><button disabled={busy || !more} onClick={() => change(page + 1)}>다음</button></div>;
}

export const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : '—');
export const fmtWon = (n) => (n == null ? '—' : `${Number(n).toLocaleString()}원`);
export function dday(iso) {
  if (!iso) return '—';
  const d = Math.ceil((new Date(iso).getTime() - Date.now()) / 86400000);
  return d < 0 ? '마감' : d === 0 ? 'D-day' : `D-${d}`;
}
