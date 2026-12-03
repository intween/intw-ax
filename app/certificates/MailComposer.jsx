'use client';

import { useEffect, useState } from 'react';
import { certificateMessage, koreanDate, mailTemplates, mailTypes, maxBody, maxCertificateRows, maxCertificateBytes, maxSubject, replyTo, sender, templatesFor } from '../../lib/certificate-mail.mjs';
import { Help, PeoplePicker, PersonFields, callJson, dbFields, requestCertificates, toPayloadPerson, usePrivate } from './shared';

const kindIds = { '재직증명서': 'employment', '경력증명서': 'career' };
const mailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const same = (a, b) => Boolean(a) && Boolean(b) && a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * 증명서 메일 발송. 이름으로 사람을 고르면 이메일은 DB 값(저장한 개인 이메일, 없으면 회사 메일)이 기본으로 들어가고,
 * ‘메일 검토’를 누를 때 발급 탭과 같은 방식으로 PDF를 만들어 바로 첨부한다. 다른 PDF를 보내야 할 때만 파일 첨부를 쓴다.
 */
export default function MailComposer({ mailEnabled, roster }) {
  const [kind, setKind] = useState(mailTypes[0]);
  const [purpose, setPurpose] = useState('');
  const [issuedOn, setIssuedOn] = useState('');
  const [selected, setSelected] = useState([]);
  const [values, setValues] = useState({});
  const [emails, setEmails] = useState({});
  const [keep, setKeep] = useState({});
  const [extra, setExtra] = useState([]);
  const [templateId, setTemplateId] = useState(mailTemplates[0].id);
  const [subject, setSubject] = useState(mailTemplates[0].subject);
  const [body, setBody] = useState(mailTemplates[0].body);
  const [making, setMaking] = useState('');
  const [batch, setBatch] = useState(null);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState(null);
  const [saved, setSaved] = useState('');
  const [error, setError] = useState(null);

  const people = roster?.people ?? [];
  const byId = new Map(people.map(p => [p.employee_id, p]));
  const chosen = selected.map(id => byId.get(id)).filter(Boolean);
  const priv = usePrivate(selected);
  const merged = id => ({ ...dbFields(priv[id]), ...values[id] });
  const personal = id => priv[id]?.personalEmail || '';
  const emailOf = p => emails[p.employee_id] ?? (personal(p.employee_id) || p.email || '');
  const isNew = p => { const e = emailOf(p).trim(); return mailPattern.test(e) && !same(e, p.email) && !same(e, personal(p.employee_id)); };
  const room = maxCertificateRows - extra.length;
  useEffect(() => () => batch?.rows.forEach(r => r.url && URL.revokeObjectURL(r.url)), [batch]);

  /** 템플릿을 고르면 제목·본문을 채운다. 이미 고친 내용이 있으면 바꾸기 전에 묻는다. */
  function applyTemplate(id, ask = true) {
    const current = mailTemplates.find(t => t.id === templateId), next = mailTemplates.find(t => t.id === id);
    const edited = current && (subject !== current.subject || body !== current.body);
    if (ask && edited && id !== templateId && !window.confirm(`고친 내용 대신 ‘${next.label}’ 템플릿으로 바꿀까요?`)) return;
    setTemplateId(id); setSubject(next.subject); setBody(next.body);
  }
  function changeKind(value) {
    setKind(value); setSelected([]);
    if (!templatesFor(value).some(t => t.id === templateId)) applyTemplate(mailTemplates[0].id, false);
  }
  const vars = (row, b) => ({ 이름: row?.name, 서류: b.kind, 용도: b.purpose, 발급일: koreanDate(b.issuedOn) });

  async function review(event) {
    event.preventDefault();
    setError(null);
    if (!chosen.length && !extra.length) { setError('보낼 사람을 고르거나 파일 첨부 수신자를 추가하세요.'); return; }
    if (!subject.trim() || !body.trim() || /[\r\n]/.test(subject)) { setError('메일 제목과 본문을 확인하세요.'); return; }
    if (chosen.length > room) { setError(`수신자는 한 번에 최대 ${maxCertificateRows}명입니다.`); return; }
    const missing = chosen.filter(p => !mailPattern.test(emailOf(p).trim())).map(p => p.name);
    if (missing.length) { setError(`이메일 주소를 확인하세요: ${missing.join(', ')}`); return; }
    if (extra.some(r => !mailPattern.test(r.email.trim()) || !r.file)) { setError('파일 첨부 수신자의 이메일과 PDF를 모두 넣어 주세요.'); return; }
    const addresses = [...chosen.map(emailOf), ...extra.map(r => r.email)].map(e => e.trim().toLowerCase());
    if (new Set(addresses).size !== addresses.length) { setError('한 번에 같은 이메일로 두 번 보낼 수 없습니다.'); return; }
    const rows = [], warnings = [];
    try {
      for (const [index, p] of chosen.entries()) {
        setMaking(`${p.name} ${kind} 만드는 중 (${index + 1}/${chosen.length})`);
        const result = await requestCertificates({ kind: kindIds[kind], format: 'pdf', purpose, issuedOn: issuedOn || roster.today,
          people: [toPayloadPerson(p.employee_id, merged(p.employee_id))] });
        const file = new File([result.blob], result.fileName, { type: 'application/pdf' });
        warnings.push(...result.warnings);
        rows.push({ key: p.employee_id, id: p.employee_id, name: p.name, email: emailOf(p).trim(), file, url: URL.createObjectURL(file),
          save: isNew(p) && keep[p.employee_id] !== false });
      }
    } catch (err) { rows.forEach(r => URL.revokeObjectURL(r.url)); setError(err.message); return; }
    finally { setMaking(''); }
    rows.push(...extra.map(r => ({ ...r, email: r.email.trim(), url: URL.createObjectURL(r.file) })));
    if (rows.reduce((t, r) => t + r.file.size, 0) > maxCertificateBytes) { rows.forEach(r => URL.revokeObjectURL(r.url)); setError('첨부 합계는 최대 3MB입니다.'); return; }
    setResults(null); setSaved('');
    setBatch({ id: crypto.randomUUID(), kind, subject: subject.trim(), body, purpose: purpose.trim(), issuedOn: issuedOn || roster.today, rows, warnings });
  }

  async function send() {
    if (!batch || !mailEnabled || busy) return;
    setBusy(true); setError(null);
    const form = new FormData();
    for (const [field, value] of Object.entries({ kind: batch.kind, subject: batch.subject, body: batch.body, purpose: batch.purpose,
      issuedOn: koreanDate(batch.issuedOn), batch: batch.id, confirmed: 'yes' })) form.set(field, value);
    for (const row of batch.rows) { form.append('recipient', row.email); form.append('name', row.name ?? ''); form.append('document', row.file); }
    try {
      const response = await fetch('/api/mail', { method: 'POST', body: form });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setResults(data.results);
      // 보낸 주소를 개인 이메일로 기억해 두면 다음부터 기본값이 된다(체크한 사람만).
      const toSave = batch.rows.filter(r => r.save && data.results.some(x => x.accepted && same(x.email, r.email)));
      let ok = 0;
      for (const r of toSave) {
        try { await callJson('/api/certificates/contact', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: r.id, email: r.email }) }); ok++; } catch {}
      }
      if (toSave.length) setSaved(ok === toSave.length ? `${ok}명의 개인 이메일을 저장했습니다. 다음부터 기본 주소로 들어갑니다.` : '일부 개인 이메일을 저장하지 못했습니다.');
    } catch (err) {
      setError(err.message || '발송 상태를 확인하지 못했습니다. 같은 검토 화면에서 다시 시도해 주세요.');
    } finally { setBusy(false); }
  }

  function startOver() {
    setBatch(null); setResults(null); setSaved(''); setSelected([]); setValues({}); setEmails({}); setKeep({}); setExtra([]);
  }

  const updateExtra = (key, patch) => setExtra(rows => rows.map(r => r.key === key ? { ...r, ...patch } : r));

  return <section className="portal-card cert-card">
    <div className="portal-heading"><h2>메일 발송</h2><Help label="메일 발송">
      <p>이름으로 사람을 고르면 이메일 주소가 자동으로 들어갑니다(저장한 개인 이메일, 없으면 회사 메일). 주소는 바로 고칠 수 있고, 새 주소는 보낸 뒤 그 사람의 개인 이메일로 저장해 다음에 기본값으로 씁니다. ‘메일 검토’를 누르면 발급 탭과 같은 증명서 PDF를 만들어 첨부합니다.</p>
    </Help></div>
    {!mailEnabled && <p className="portal-empty">미리보기를 사용할 수 있습니다. 실제 발송은 발신 서비스 연결 후 활성화됩니다.</p>}
    {error && <p className="portal-error cert-pre" role="alert">{error}</p>}
    <form onSubmit={review} hidden={Boolean(batch)}>
      {!roster?.people && <p className="muted">{roster?.error ?? '명부 조회 중'}</p>}
      {roster?.people && <>
        <div className="cert-grid">
          <label>서류 <select value={kind} onChange={e => changeKind(e.target.value)}>
            {mailTypes.map(type => <option key={type}>{type}</option>)}</select></label>
          <label>용도(제출처) <input value={purpose} maxLength={100} placeholder="예: 금융기관 제출용" onChange={e => setPurpose(e.target.value)} /></label>
          <label>발급일 <input type="date" value={issuedOn || roster.today} onChange={e => setIssuedOn(e.target.value)} /></label>
        </div>
        <PeoplePicker people={people} selected={selected} setSelected={setSelected} max={room} statusFilter={kind === mailTypes[0] ? '재직' : 'all'} key={kind} />
        {chosen.length > 0 && <ul className="cert-mail-list" aria-label="받는 사람">{chosen.map(p => {
          const id = p.employee_id, email = emailOf(p), options = [['회사', p.email], ['개인', personal(id)]].filter(([, v]) => v);
          return <li key={id} className="cert-mail-to">
            <h3>{p.name} <span className="muted">{[p.department, p.position].filter(Boolean).join(' · ')}</span></h3>
            <div>
              <label>받는 이메일<input type="email" maxLength={254} value={email} placeholder="name@example.com" aria-invalid={!mailPattern.test(email.trim())}
                onChange={e => setEmails(c => ({ ...c, [id]: e.target.value }))} /></label>
              <button type="button" onClick={() => setSelected(selected.filter(x => x !== id))}>빼기</button>
            </div>
            {options.length > 0 && <div className="cert-mail-pick">{options.map(([label, value]) =>
              <button key={label} type="button" aria-pressed={same(email, value)} onClick={() => setEmails(c => ({ ...c, [id]: value }))}>{label} {value}</button>)}</div>}
            {isNew(p) && <label className="muted"><input type="checkbox" checked={keep[id] !== false} onChange={e => setKeep(c => ({ ...c, [id]: e.target.checked }))} /> 보낸 뒤 이 주소를 {p.name}님의 개인 이메일로 저장</label>}
            <details><summary>증명서 내용 확인·수정</summary>
              <PersonFields person={p} kind={kindIds[kind]} value={merged(id)} db={priv[id]} set={v => setValues(c => ({ ...c, [id]: v }))} />
            </details>
          </li>;
        })}</ul>}
      </>}
      <details className="cert-roster-mail" open={extra.length > 0 || undefined}>
        <summary>다른 PDF 파일을 직접 첨부해서 보내기 (선택)</summary>
        {extra.map(row => <div className="ax-mail-row" key={row.key}>
          <label>받는 이메일<input type="email" maxLength={254} value={row.email} onChange={e => updateExtra(row.key, { email: e.target.value })} /></label>
          <label>PDF 파일<input type="file" accept=".pdf,application/pdf" onChange={e => updateExtra(row.key, { file: e.target.files[0] ?? null })} /></label>
          <button type="button" onClick={() => setExtra(rows => rows.filter(r => r.key !== row.key))}>제거</button>
        </div>)}
        <button type="button" disabled={chosen.length + extra.length >= maxCertificateRows}
          onClick={() => setExtra(rows => [...rows, { key: crypto.randomUUID(), email: '', file: null }])}>파일 첨부 수신자 추가</button>
      </details>
      <fieldset className="cert-mail-body"><legend>메일 내용</legend>
        <div className="cert-mail-pick" role="group" aria-label="메일 템플릿">{templatesFor(kind).map(t =>
          <button key={t.id} type="button" aria-pressed={templateId === t.id} onClick={() => applyTemplate(t.id)}>{t.label}</button>)}</div>
        <label>제목<input value={subject} maxLength={maxSubject} onChange={e => setSubject(e.target.value.replace(/[\r\n]/g, ' '))} /></label>
        <label>본문<textarea rows={11} value={body} maxLength={maxBody} onChange={e => setBody(e.target.value)} /></label>
        <p className="muted">{'{이름} {서류} {용도} {발급일}'}은 받는 사람마다 자동으로 바뀝니다. 템플릿을 고른 뒤 필요한 말을 더 적어 보내세요.</p>
      </fieldset>
      {making && <div className="portal-progress" role="status"><progress aria-label={making} /><span>{making}</span></div>}
      <button className="primary" disabled={Boolean(making) || (!chosen.length && !extra.length)}>
        {chosen.length ? `${chosen.length}명 증명서 만들어 메일 검토` : '메일 검토'}</button>
    </form>
    {batch && <>
      <h3>발송 전 확인</h3>
      <p>발신자 {sender}<br />회신 주소 {replyTo}</p>
      <ul className="cert-mail-review" aria-label="받는 사람과 첨부">{batch.rows.map(row => <li key={row.key}>
        <strong>{row.name ?? row.email}</strong>{row.name && ` · ${row.email}`} · <a href={row.url} target="_blank" rel="noreferrer">{row.file.name}</a>
        {row.save && <small className="muted"> · 보낸 뒤 개인 이메일로 저장</small>}
      </li>)}</ul>
      {batch.warnings.length > 0 && <ul className="cert-warn" aria-label="확인할 내용">{batch.warnings.map(w => <li key={w}>{w}</li>)}</ul>}
      {(() => { const first = batch.rows[0], sample = certificateMessage(batch, vars(first, batch)); return <>
        <p className="muted">{first.name ?? first.email}님에게 가는 메일{batch.rows.length > 1 ? ' (다른 사람은 이름만 바뀝니다)' : ''}</p>
        <div className="ax-mail-summary"><strong>{sample.subject}</strong><p>{sample.text}</p></div></>; })()}
      {busy && <div role="status"><progress aria-label="메일 접수 중" />메일 접수 중</div>}
      {results && <ul aria-label="수신자별 처리 결과">{results.map(result => <li key={result.email}>
        {result.email} · {result.accepted ? '발송 완료(발송 서비스 접수)' : '접수 미확인'}</li>)}</ul>}
      {saved && <p className="muted" role="status">{saved}</p>}
      <div className="toolbar">
        {!results && <button type="button" disabled={busy} onClick={() => setBatch(null)}>받는 사람·내용 수정</button>}
        {(!results || results.some(result => !result.accepted)) && <button className="primary" type="button" disabled={!mailEnabled || busy} onClick={send}>
          {results || error ? '같은 발송 요청 다시 보내기' : `${batch.rows.length}건 발송`}</button>}
        {results && <button type="button" onClick={startOver}>새 메일 쓰기</button>}
      </div>
    </>}
  </section>;
}
