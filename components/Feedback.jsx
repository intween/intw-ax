'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Icon from './Icon';
import { AUTO_STATUS, FEEDBACK_KINDS, KIND_LABEL, MAX_MESSAGE, SHOT_MAX_BYTES, STATUS_LABEL, autoBusy, autoStatus, pageLabel } from '../lib/feedback.mjs';

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const when = value => value ? new Date(value).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';

// 지금 탭 한 장 캡처(화면 공유 창에서 '이 탭' 선택) → 바로 공유 끔.
async function captureTab() {
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: 'browser' }, audio: false, preferCurrentTab: true, selfBrowserSurface: 'include', surfaceSwitching: 'exclude' });
  try {
    const video = document.createElement('video');
    video.muted = true; video.playsInline = true; video.srcObject = stream;
    await video.play();
    await wait(350);
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth; canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0);
    return await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  } finally { stream.getTracks().forEach(track => track.stop()); }
}
// 가로 1600px·1.5MB 이하 JPEG로 줄인다.
async function shrink(file) {
  if (!file || !/^image\//.test(file.type || '')) throw new Error('이미지 파일만 붙일 수 있어요.');
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => { const el = new Image(); el.onload = () => resolve(el); el.onerror = () => reject(new Error('이미지를 읽지 못했어요.')); el.src = url; });
    for (const [scale, quality] of [[1, 0.85], [1, 0.72], [0.8, 0.7], [0.6, 0.65], [0.45, 0.6]]) {
      const width = Math.max(1, Math.round(Math.min(1600, img.naturalWidth) * scale));
      const height = Math.max(1, Math.round(img.naturalHeight * (width / img.naturalWidth)));
      const canvas = document.createElement('canvas');
      canvas.width = width; canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, width, height); ctx.drawImage(img, 0, 0, width, height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (blob && blob.size <= SHOT_MAX_BYTES) return blob;
    }
  } finally { URL.revokeObjectURL(url); }
  throw new Error('이미지가 너무 커요. 더 작은 이미지를 붙여 주세요.');
}

/** 모든 업무 화면 오른쪽 아래의 '의견 보내기'. 긴급(Urgent)으로 보내면 자동 개선이 시작된다. */
export default function Feedback() {
  const [open, setOpen] = useState(false), [tab, setTab] = useState('write');
  const [kind, setKind] = useState('idea'), [text, setText] = useState(''), [urgent, setUrgent] = useState(false);
  const [shot, setShot] = useState(null), [busy, setBusy] = useState(false), [capturing, setCapturing] = useState(false);
  const [note, setNote] = useState(null), [mine, setMine] = useState(null), [mineError, setMineError] = useState(''), [zoom, setZoom] = useState('');
  const panel = useRef(null), fileInput = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const esc = event => { if (event.key === 'Escape') { if (zoom) setZoom(''); else setOpen(false); } };
    window.addEventListener('keydown', esc);
    if (tab === 'write') panel.current?.querySelector('textarea')?.focus();
    return () => window.removeEventListener('keydown', esc);
  }, [open, tab, zoom]);
  useEffect(() => () => { if (shot?.url) URL.revokeObjectURL(shot.url); }, [shot]);

  const loadMine = useCallback(async () => {
    try {
      const res = await fetch('/api/feedback?scope=mine', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setMine(data.rows); setMineError('');
    } catch (error) { setMineError(error.message || '불러오지 못했어요.'); }
  }, []);
  useEffect(() => { if (open && tab === 'mine') loadMine(); }, [open, tab, loadMine]);
  const waiting = open && tab === 'mine' && (mine || []).some(row => autoBusy(autoStatus(row)));
  useEffect(() => { if (!waiting) return undefined; const timer = setInterval(loadMine, 6000); return () => clearInterval(timer); }, [waiting, loadMine]);

  async function attach(file) {
    try { const blob = await shrink(file); setShot({ blob, url: URL.createObjectURL(blob) }); setNote(null); }
    catch (error) { setNote({ ok: false, text: error.message }); }
  }
  async function capture() {
    if (!navigator.mediaDevices?.getDisplayMedia) { fileInput.current?.click(); return; }
    setCapturing(true); setNote(null);
    try { await wait(120); await attach(await captureTab()); }
    catch (error) {
      setNote({ ok: false, text: error?.name === 'NotAllowedError' || error?.name === 'AbortError'
        ? '캡처를 취소했어요. 이미지 첨부나 붙여넣기(Ctrl+V)도 돼요.' : '이 브라우저에서는 바로 캡처가 안 돼요. 캡처한 이미지를 첨부해 주세요.' });
    } finally { setCapturing(false); }
  }
  function paste(event) {
    const item = [...(event.clipboardData?.items || [])].find(entry => entry.kind === 'file' && entry.type.startsWith('image/'));
    if (!item) return;
    event.preventDefault();
    attach(item.getAsFile());
  }
  async function send(event) {
    event.preventDefault();
    if (busy || !text.trim()) return;
    setBusy(true); setNote(null);
    try {
      const form = new FormData();
      form.set('kind', kind); form.set('message', text.trim());
      form.set('page', pageLabel(location.pathname, location.search, document.querySelector('main h1')?.textContent));
      if (urgent) form.set('urgent', '1');
      if (shot) form.set('image', shot.blob, 'shot.jpg');
      const res = await fetch('/api/feedback', { method: 'POST', body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || '보내지 못했어요.');
      setText(''); setUrgent(false); setShot(null); setKind('idea');
      setNote({ ok: true, text: urgent ? '긴급 의견으로 보냈어요. 바로 살펴볼게요.' : '보내 주셔서 고맙습니다. 운영팀이 확인할게요.' });
      setMine(null);
      setTimeout(() => { setTab('mine'); setNote(null); }, 1300);
    } catch (error) { setNote({ ok: false, text: error.message || '보내지 못했어요. 잠시 후 다시 시도해 주세요.' }); }
    finally { setBusy(false); }
  }

  return <div className="il-fb">
    {open && <section ref={panel} className={`il-fb-panel${capturing ? ' is-hidden' : ''}${urgent && tab === 'write' ? ' is-urgent' : ''}`} role="dialog" aria-label="의견 보내기"
      onPaste={tab === 'write' ? paste : undefined}>
      <header className="il-fb-head">
        <strong>의견 보내기</strong>
        {tab === 'write' && <label className={`il-fb-urgent${urgent ? ' on' : ''}`} title="급하게 고쳐야 하면 체크하세요">
          <input type="checkbox" checked={urgent} onChange={event => setUrgent(event.target.checked)} />Urgent</label>}
        <button type="button" className="il-fb-x" aria-label="닫기" onClick={() => setOpen(false)}><Icon name="close" /></button>
      </header>
      <div className="il-fb-tabs" role="tablist">
        {[['write', '의견 쓰기'], ['mine', '내가 보낸 의견']].map(([value, label]) =>
          <button key={value} type="button" role="tab" aria-selected={tab === value} onClick={() => setTab(value)}>{label}</button>)}
      </div>
      {tab === 'write' ? <form className="il-fb-form" onSubmit={send}>
        <div className="il-fb-kinds" role="group" aria-label="의견 종류">
          {FEEDBACK_KINDS.map(([value, label]) => <button key={value} type="button" aria-pressed={kind === value} onClick={() => setKind(value)}>{label}</button>)}
        </div>
        <textarea value={text} maxLength={MAX_MESSAGE} rows={5} onChange={event => setText(event.target.value)}
          placeholder="불편했던 점이나 바라는 점을 적어 주세요. 화면 캡처를 붙이면 더 빨리 고칠 수 있어요." />
        <div className="il-fb-attach">
          <button type="button" onClick={capture} disabled={busy || capturing}><Icon name="camera" />화면 캡처</button>
          <button type="button" onClick={() => fileInput.current?.click()} disabled={busy}><Icon name="image" />이미지 첨부</button>
          <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp" hidden
            onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) attach(file); }} />
          {!shot && <small>붙여넣기(Ctrl+V)도 돼요</small>}
        </div>
        {shot && <div className="il-fb-thumb">
          <button type="button" onClick={() => setZoom(shot.url)} aria-label="캡처 크게 보기"><img src={shot.url} alt="첨부한 화면 캡처" /></button>
          <button type="button" className="il-fb-link" onClick={() => setShot(null)}>캡처 빼기</button>
        </div>}
        <footer className="il-fb-foot">
          {note ? <span role="status" className={note.ok ? 'ok' : 'bad'}>{note.text}</span> : <small>{text.length}/{MAX_MESSAGE}</small>}
          <button className={`primary${urgent ? ' il-fb-send-urgent' : ''}`} disabled={busy || !text.trim()}>{busy ? '보내는 중…' : urgent ? '긴급으로 보내기' : '보내기'}</button>
        </footer>
      </form> : <div className="il-fb-mine">
        {mineError && <p className="bad" role="alert">{mineError}</p>}
        {!mine && !mineError && <p className="muted">불러오는 중…</p>}
        {mine && !mine.length && <p className="il-fb-empty">아직 보낸 의견이 없어요.</p>}
        {mine?.length > 0 && <ul>{mine.map(row => {
          const code = autoStatus(row), auto = AUTO_STATUS[code] || AUTO_STATUS.none;
          return <li key={row.id}>
            <div className="il-fb-meta">
              {row.urgent && <span className="il-pill red">Urgent</span>}
              <span className="il-pill">{KIND_LABEL[row.kind] || row.kind}</span>
              <span className={`il-pill ${row.status === 'done' ? 'green' : row.status === 'new' ? 'amber' : 'blue'}`}>{STATUS_LABEL[row.status] || row.status}</span>
              <time dateTime={row.created_at}>{when(row.created_at)}</time>
            </div>
            <p>{row.message}</p>
            {row.urgent && auto.user && <p className={`il-fb-auto tone-${auto.tone || 'plain'}`}>{autoBusy(code) && <i aria-hidden="true" />}{auto.user}</p>}
            {row.screenshot_url && <button type="button" className="il-fb-mini" onClick={() => setZoom(row.screenshot_url)} aria-label="보낸 캡처 크게 보기"><img src={row.screenshot_url} alt="보낸 화면 캡처" /></button>}
          </li>;
        })}</ul>}
      </div>}
    </section>}
    {zoom && <div className="il-fb-zoom" role="dialog" aria-label="캡처 크게 보기" onClick={() => setZoom('')}><img src={zoom} alt="화면 캡처" /></div>}
    {!capturing && <button type="button" className="il-fb-pill" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="chat" /><span>의견 보내기</span></button>}
  </div>;
}
