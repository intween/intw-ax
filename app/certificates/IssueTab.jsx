'use client';

import { useEffect, useState } from 'react';
import { Help, PeoplePicker, PersonFields, dbFields, requestCertificates, saveBlob, toPayloadPerson, usePrivate } from './shared';

const kinds = [['employment', '재직증명서'], ['career', '경력증명서']];

export default function IssueTab({ roster, owner, templates }) {
  const [kind, setKind] = useState('employment');
  const [selected, setSelected] = useState([]);
  const [values, setValues] = useState({});
  const [purpose, setPurpose] = useState('');
  const [issuedOn, setIssuedOn] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState(null);
  const [preview, setPreview] = useState(null); // { url, warnings, name }
  const { people, today } = roster;
  useEffect(() => { if (today && !issuedOn) setIssuedOn(today); }, [today, issuedOn]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url); }, [preview]);
  const priv = usePrivate(selected);
  const merged = id => ({ ...dbFields(priv[id]), ...values[id] });
  const byId = new Map((people ?? []).map(p => [p.employee_id, p]));
  const chosen = selected.map(id => byId.get(id)).filter(Boolean);
  const hasHwpx = owner && templates?.[kind];
  const payload = (format, ids = selected) => ({ kind, format, purpose, issuedOn,
    people: ids.map(id => toPayloadPerson(id, merged(id))) });

  async function run(label, format, ids, done) {
    setBusy(label); setError(null);
    try { done(await requestCertificates(payload(format, ids))); }
    catch (e) { setError(e.message); }
    finally { setBusy(''); }
  }
  const makePreview = () => run('미리보기 만드는 중', 'pdf', selected.slice(0, 1), r => setPreview({ url: URL.createObjectURL(r.blob), warnings: r.warnings, name: chosen[0]?.name }));
  const download = format => run('문서 만드는 중', format, selected, r => { saveBlob(r.blob, r.fileName); setPreview(p => p && { ...p, warnings: r.warnings }); });
  const ready = chosen.length > 0 && !busy;

  return <section className="portal-card cert-card">
    <div className="portal-heading"><h2>발급</h2><Help label="발급">
      <p>명부에서 사람을 고르고 증명서 종류·용도·발급일을 정합니다. 생년월일·성별·주소는 비공개 명부(Owner·관리자 전용)의 값이 칸에 미리 들어가며(‘명부 값’ 표시), 고치면 이번 발급에만 그 값을 씁니다. 명부에도 없으면 비워 둡니다. 주민등록번호는 뒷자리를 만들지 않고 앞 6자리와 성별 숫자만 표시합니다.</p>
    </Help></div>
    {roster.error && <p className="portal-error" role="alert">{roster.error}</p>}
    {!people && !roster.error && <div className="portal-progress" role="status"><progress aria-label="명부 조회 중" /><span>명부 조회 중</span></div>}
    {people && <>
      <div className="cert-grid">
        <fieldset className="cert-kind"><legend>증명서 종류</legend>
          {kinds.map(([id, label]) => <label key={id}><input type="radio" name="kind" checked={kind === id}
            onChange={() => { setKind(id); setPreview(null); }} /> {label}</label>)}
        </fieldset>
        <label>용도(제출처) <input value={purpose} maxLength={100} placeholder="예: 금융기관 제출용" onChange={e => setPurpose(e.target.value)} /></label>
        <label>발급일 <input type="date" value={issuedOn} onChange={e => setIssuedOn(e.target.value)} /></label>
      </div>
      <PeoplePicker people={people} selected={selected} setSelected={ids => { setSelected(ids); setPreview(null); }} statusFilter={kind === 'employment' ? '재직' : 'all'} key={kind} />
      {chosen.length > 0 && <div className="cert-people">
        <h3>선택한 사람 정보 확인 <Help label="사람별 정보"><p>필수 표시가 있는 칸은 비어 있으면 발급되지 않습니다. 나머지는 비워도 발급되며 해당 칸이 빈칸으로 나옵니다.</p></Help></h3>
        {chosen.map(p => <PersonFields key={p.employee_id} person={p} kind={kind} value={merged(p.employee_id)} db={priv[p.employee_id]}
          set={v => setValues(c => ({ ...c, [p.employee_id]: v }))} />)}
      </div>}
      {busy && <div className="portal-progress" role="status"><progress aria-label={busy} /><span>{busy}</span></div>}
      {error && <p className="portal-error cert-pre" role="alert">{error}</p>}
      <div className="cert-row">
        <button type="button" disabled={!ready} onClick={makePreview}>미리보기{chosen.length > 1 ? ` (${chosen[0].name})` : ''}</button>
        <button type="button" className="primary" disabled={!ready} onClick={() => download('pdf')}>{chosen.length > 1 ? `PDF ${chosen.length}개 ZIP 받기` : 'PDF 받기'}</button>
        {owner && <button type="button" disabled={!ready || !hasHwpx} title={hasHwpx ? '' : '양식 관리에서 이 증명서의 HWPX 양식을 등록하세요'}
          onClick={() => download('hwpx')}>HWPX 받기</button>}
        {owner && <button type="button" disabled={!ready || !hasHwpx} onClick={() => download('both')}>PDF+HWPX ZIP</button>}
      </div>
      {!owner && <p className="muted">HWPX 양식 출력과 직인은 Owner만 사용할 수 있습니다.</p>}
      {owner && !hasHwpx && <p className="muted">HWPX 출력을 쓰려면 ‘양식 관리’ 탭에서 {kinds.find(([id]) => id === kind)[1]} 양식을 등록하세요.</p>}
      {preview && <div className="cert-preview">
        {preview.warnings.length > 0 && <ul className="cert-warn" aria-label="확인할 내용">{preview.warnings.map(w => <li key={w}>{w}</li>)}</ul>}
        <iframe title={`${preview.name} 증명서 미리보기`} src={preview.url} />
      </div>}
    </>}
  </section>;
}
