'use client';

import { useState } from 'react';
import { certificateMessage, mailTypes, maxCertificateRows, maxCertificateBytes, replyTo, sender } from '../../lib/certificate-mail.mjs';

const empty = { key: 'first', email: '', file: null };

export default function MailComposer({ mailEnabled }) {
  const [kind, setKind] = useState(mailTypes[0]);
  const [note, setNote] = useState('');
  const [rows, setRows] = useState([empty]);
  const [batch, setBatch] = useState(null);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState(null);
  const [error, setError] = useState(null);
  const message = certificateMessage(kind, note.trim());
  const attachmentBytes = rows.reduce((total, row) => total + (row.file?.size ?? 0), 0);

  function update(index, patch) {
    setRows(current => current.map((row, i) => i === index ? { ...row, ...patch } : row));
  }

  function preview(event) {
    event.preventDefault();
    setError(null);
    if (attachmentBytes > maxCertificateBytes) {
      setError('첨부 합계는 최대 3MB입니다.');
      return;
    }
    if (new Set(rows.map(row => row.email.trim().toLowerCase())).size !== rows.length) {
      setError('한 번에 같은 수신자를 두 번 지정할 수 없습니다.');
      return;
    }
    setBatch({ id: crypto.randomUUID(), kind, note, rows });
  }

  async function send() {
    if (!batch || !mailEnabled || busy) return;
    setBusy(true);
    setError(null);
    const form = new FormData();
    for (const [field, value] of Object.entries({ kind: batch.kind, note: batch.note, batch: batch.id, confirmed: 'yes' })) {
      form.set(field, value);
    }
    for (const row of batch.rows) {
      form.append('recipient', row.email.trim());
      form.append('document', row.file);
    }
    try {
      const response = await fetch('/api/mail', { method: 'POST', body: form });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setResults(data.results);
    } catch (err) {
      setError(err.message || '발송 상태를 확인하지 못했습니다. 같은 검토 화면에서 다시 시도해 주세요.');
    } finally {
      setBusy(false);
    }
  }

  return <section className="portal-card">
    {!mailEnabled && <p className="portal-empty">미리보기를 사용할 수 있습니다. 실제 발송은 발신 서비스 연결 후 활성화됩니다.</p>}
    {error && <p className="portal-error" role="alert">{error}</p>}
    <form onSubmit={preview} hidden={Boolean(batch)}>
      <label>서류 유형 <select value={kind} onChange={event => setKind(event.target.value)}>
        {mailTypes.map(type => <option key={type}>{type}</option>)}
      </select></label>
      {rows.map((row, i) => <div className="ax-mail-row" key={row.key}>
        <label>수신자 {i + 1}<input type="email" maxLength={254} value={row.email} required
          onChange={event => update(i, { email: event.target.value })} /></label>
        <label>증명서 PDF<input type="file" accept=".pdf,application/pdf" required
          onChange={event => update(i, { file: event.target.files[0] ?? null })} /></label>
        <button type="button" disabled={rows.length === 1} onClick={() => setRows(rows.filter(item => item.key !== row.key))}>제거</button>
      </div>)}
      <button type="button" disabled={rows.length >= maxCertificateRows}
        onClick={() => setRows([...rows, { ...empty, key: crypto.randomUUID() }])}>수신자 추가</button>
      <label>추가 안내 문구<textarea maxLength={1200} value={note} onChange={event => setNote(event.target.value)} /></label>
      <button className="primary">메일 검토</button>
    </form>
    {batch && <>
      <h2>발송 전 확인</h2>
      <p>발신자 {sender}<br />회신 주소 {replyTo}</p>
      <ul>{batch.rows.map(row => <li key={row.key}>{row.email} · {row.file.name}</li>)}</ul>
      <div className="ax-mail-summary"><strong>{message.subject}</strong><p>{message.text}</p></div>
      {busy && <div role="status"><progress aria-label="메일 접수 중" />메일 접수 중</div>}
      {results && <ul aria-label="수신자별 처리 결과">{results.map(result => <li key={result.email}>
        {result.email} · {result.accepted ? '발송 서비스 접수 완료' : '접수 미확인'}
      </li>)}</ul>}
      <div className="toolbar">
        {!results && <button type="button" disabled={busy} onClick={() => setBatch(null)}>수신자·첨부 수정</button>}
        {(!results || results.some(result => !result.accepted)) && <button className="primary" type="button" disabled={!mailEnabled || busy} onClick={send}>
          {results || error ? '같은 발송 요청 다시 확인' : `${batch.rows.length}건 발송`}
        </button>}
      </div>
    </>}
  </section>;
}
