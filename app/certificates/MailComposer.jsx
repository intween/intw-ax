'use client';

import { useState } from 'react';
import { certificateMessage, mailTypes, maxCertificateRows, maxCertificateBytes, replyTo, sender } from '../../lib/certificate-mail.mjs';
import { Help, PeoplePicker, PersonFields, requestCertificates, toPayloadPerson } from './shared';

const empty = { key: 'first', email: '', file: null };

const kindIds = { '재직증명서': 'employment', '경력증명서': 'career' };

export default function MailComposer({ mailEnabled, roster }) {
  const [selected, setSelected] = useState([]);
  const [values, setValues] = useState({});
  const [purpose, setPurpose] = useState('');
  const [issuedOn, setIssuedOn] = useState('');
  const [making, setMaking] = useState('');
  const [kind, setKind] = useState(mailTypes[0]);
  const [note, setNote] = useState('');
  const [rows, setRows] = useState([empty]);
  const [batch, setBatch] = useState(null);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState(null);
  const [error, setError] = useState(null);
  const message = certificateMessage(kind, note.trim());
  const attachmentBytes = rows.reduce((total, row) => total + (row.file?.size ?? 0), 0);

  const people = roster?.people ?? [];
  const byId = new Map(people.map(p => [p.employee_id, p]));
  const chosen = selected.map(id => byId.get(id)).filter(Boolean);
  const room = maxCertificateRows - rows.filter(r => r.file).length;

  /** 선택한 사람마다 PDF를 만들어 수신자 목록에 넣는다. 이메일은 명부의 이메일이 기본값이며 수정할 수 있다. */
  async function addFromRoster() {
    setError(null);
    if (chosen.length > room) { setError(`수신자는 한 번에 최대 ${maxCertificateRows}명입니다.`); return; }
    const added = [];
    try {
      for (const [index, person] of chosen.entries()) {
        setMaking(`${person.name} 증명서 만드는 중 (${index + 1}/${chosen.length})`);
        const result = await requestCertificates({ kind: kindIds[kind], format: 'pdf', purpose, issuedOn: issuedOn || roster.today,
          people: [toPayloadPerson(person.employee_id, values[person.employee_id])] });
        added.push({ key: crypto.randomUUID(), email: person.email ?? '', name: person.name, generated: true,
          file: new File([result.blob], result.fileName, { type: 'application/pdf' }) });
      }
      setRows(current => [...current.filter(r => r.email || r.file), ...added]);
      setSelected([]);
    } catch (err) { setError(err.message); }
    finally { setMaking(''); }
  }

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
      <details className="cert-roster-mail" open={chosen.length > 0 || undefined}>
        <summary>명부에서 바로 발급해서 보내기</summary>
        <p className="muted">사람을 고르면 증명서 PDF를 자동으로 만들어 첨부하고, 수신자 이메일은 명부의 이메일로 채웁니다(수정 가능).
          <Help label="명부에서 발급"><p>명부에 이메일이 없으면 비어 있으니 직접 입력하세요. 생년월일·성별·주소는 비공개 명부에서 자동으로 채우며, 아래에 입력하면 그 값을 우선합니다. 만든 PDF는 아래 목록에서 확인한 뒤 ‘메일 검토’로 이어집니다.</p></Help></p>
        {!roster?.people && <p className="muted">{roster?.error ?? '명부 조회 중'}</p>}
        {roster?.people && <>
          <div className="cert-grid">
            <label>용도(제출처) <input value={purpose} maxLength={100} onChange={event => setPurpose(event.target.value)} /></label>
            <label>발급일 <input type="date" value={issuedOn || roster.today} onChange={event => setIssuedOn(event.target.value)} /></label>
          </div>
          <PeoplePicker people={people} selected={selected} setSelected={setSelected} max={maxCertificateRows} statusFilter={kind === mailTypes[0] ? '재직' : 'all'} key={kind} />
          {chosen.map(p => <PersonFields key={p.employee_id} person={p} kind={kindIds[kind]} value={values[p.employee_id] ?? {}}
            set={v => setValues(c => ({ ...c, [p.employee_id]: v }))} />)}
          {making && <div className="portal-progress" role="status"><progress aria-label={making} /><span>{making}</span></div>}
          <button type="button" disabled={!chosen.length || Boolean(making)} onClick={addFromRoster}>선택한 {chosen.length}명 PDF 만들어 수신자에 추가</button>
        </>}
      </details>
      {rows.map((row, i) => <div className="ax-mail-row" key={row.key}>
        <label>수신자 {i + 1}{row.name ? ` · ${row.name}` : ''}<input type="email" maxLength={254} value={row.email} required
          onChange={event => update(i, { email: event.target.value })} /></label>
        {row.generated ? <div>자동 생성 PDF<br /><small>{row.file.name}</small></div>
          : <label>증명서 PDF<input type="file" accept=".pdf,application/pdf" required
            onChange={event => update(i, { file: event.target.files[0] ?? null })} /></label>}
        <button type="button" disabled={rows.length === 1 && !row.generated} onClick={() => setRows(rows.length === 1 ? [{ ...empty, key: crypto.randomUUID() }] : rows.filter(item => item.key !== row.key))}>제거</button>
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
