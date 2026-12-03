'use client';

import { useEffect, useState } from 'react';
import { Help, callJson } from './shared';

const labels = { name: '성명', rrn: '주민등록번호', address: '주소', dept: '부서', title: '직위', period: '기간', sentence: '증명문구',
  issued: '발급일', watermark: '워터마크(제거)', purpose: '용도', duty: '담당업무' };

function post(fields) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  return callJson('/api/certificates/settings', { method: 'POST', body: form });
}

function KindSettings({ item, onChange, run }) {
  const [runs, setRuns] = useState(null);
  const [mapping, setMapping] = useState(item.mapping ?? {});
  const [guess, setGuess] = useState({});
  useEffect(() => { setMapping(item.mapping ?? {}); }, [item.mapping]);
  useEffect(() => {
    if (!item.present) { setRuns(null); return; }
    let live = true;
    callJson(`/api/certificates/settings?runs=${item.kind}`).then(d => { if (live) { setRuns(d.runs); setGuess(d.guess); } }).catch(() => {});
    return () => { live = false; };
  }, [item.present, item.kind, item.updatedAt]);
  const fieldOf = text => Object.entries(mapping).find(([, v]) => v === text)?.[0] ?? '';
  function assign(text, field) {
    setMapping(m => {
      const next = Object.fromEntries(Object.entries(m).filter(([k, v]) => v !== text && k !== field));
      if (field) next[field] = text;
      return next;
    });
  }
  return <div className="cert-kind-box">
    <h3>{item.label} 양식 <span className="portal-role">{item.present ? '등록됨' : '미등록'}</span></h3>
    <div className="cert-row">
      <label>HWPX 파일 <input type="file" accept=".hwpx" onChange={e => {
        const file = e.target.files[0]; e.target.value = '';
        if (file) run('양식 올리는 중', async () => { const d = await post({ op: 'template', kind: item.kind, file }); setRuns(d.runs); setGuess(d.guess); setMapping({}); onChange(await callJson('/api/certificates/settings'), '양식을 올렸습니다. 아래에서 항목을 연결하고 저장하세요.'); });
      }} /></label>
      {item.present && <button type="button" onClick={() => confirm(`${item.label} 양식을 삭제할까요?`) && run('양식 삭제 중', async () => onChange(await post({ op: 'remove-template', kind: item.kind }), '양식을 삭제했습니다.'))}>양식 삭제</button>}
    </div>
    {item.present && runs && <>
      <p>양식 안의 문구 목록입니다. 발급 때 바뀔 문구(예: 샘플 성명, 샘플 주소)의 <b>항목</b>을 고르세요. 연결하지 않은 문구는 그대로 유지됩니다.
        <Help label="항목 연결"><p>양식에 들어 있는 샘플 문구가 발급 때 해당 사람의 값으로 교체됩니다. 증명문구는 문장 전체, 기간은 “입사일 ~ 현재” 문구 전체를 선택하세요. 워터마크로 연결하면 발급 문서에서 지워집니다.</p></Help></p>
      <div className="cert-row"><button type="button" onClick={() => setMapping(guess)}>자동 감지 적용</button>
        <button type="button" onClick={() => setMapping({})}>연결 모두 지우기</button></div>
      <div className="table-wrap"><table>
        <thead><tr><th scope="col">양식 안의 문구</th><th scope="col">항목</th></tr></thead>
        <tbody>{runs.map(r => <tr key={r.text}><td className="cert-run">{r.text}{r.count > 1 && <small> ×{r.count}</small>}</td>
          <td><select aria-label={`${r.text} 연결 항목`} value={fieldOf(r.text)} onChange={e => assign(r.text, e.target.value)}>
            <option value="">연결 안 함</option>{Object.entries(labels).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></td></tr>)}</tbody>
      </table></div>
      <div className="cert-row"><button type="button" className="primary" onClick={() => run('연결 저장 중', async () => onChange(await post({ op: 'mapping', kind: item.kind, mapping: JSON.stringify(mapping) }), '항목 연결을 저장했습니다.'))}>연결 저장</button></div>
    </>}
  </div>;
}

export default function TemplateSettings({ onTemplates }) {
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState(null);
  const [company, setCompany] = useState({ name: '', ceo: '', address: '' });
  function apply(next, text) { setState(next); setCompany(next.company); onTemplates?.(Object.fromEntries(next.kinds.map(k => [k.kind, k.present && Object.keys(k.mapping).length > 0]))); if (text) setMessage({ text }); }
  async function run(label, action) {
    setBusy(label); setMessage(null);
    try { await action(); } catch (e) { setMessage({ text: e.message, error: true }); } finally { setBusy(''); }
  }
  useEffect(() => { run('양식 정보 불러오는 중', async () => apply(await callJson('/api/certificates/settings'))); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return <section className="portal-card cert-card">
    <div className="portal-heading"><h2>양식 관리</h2><Help label="양식 관리">
      <p>회사의 실제 HWPX 양식과 직인은 비공개 저장소에 보관되며 Owner만 볼 수 있습니다. 저장소 코드에는 들어가지 않습니다. 양식을 올리면 안의 문구가 표시되고, 바뀔 문구를 항목에 연결하면 발급 때 원본 서식 그대로 값만 교체됩니다.</p>
    </Help></div>
    {busy && <div className="portal-progress" role="status"><progress aria-label={busy} /><span>{busy}</span></div>}
    {message && <p className={message.error ? 'portal-error' : 'portal-success'} role={message.error ? 'alert' : 'status'}>{message.text}</p>}
    {state && <>
      {state.kinds.map(item => <KindSettings key={item.kind} item={item} onChange={apply} run={run} />)}
      <div className="cert-kind-box">
        <h3>회사 정보 · 직인 (PDF용)</h3>
        <div className="cert-grid">
          <label>회사명 <input value={company.name} maxLength={100} onChange={e => setCompany({ ...company, name: e.target.value })} /></label>
          <label>대표이사 성명 <input value={company.ceo} maxLength={60} onChange={e => setCompany({ ...company, ceo: e.target.value })} /></label>
          <label className="cert-wide">회사 주소(선택) <input value={company.address} maxLength={160} onChange={e => setCompany({ ...company, address: e.target.value })} /></label>
        </div>
        <div className="cert-row">
          <button type="button" onClick={() => run('저장 중', async () => apply(await post({ op: 'company', company: JSON.stringify(company) }), '회사 정보를 저장했습니다.'))}>회사 정보 저장</button>
          <label>직인 이미지(PNG/JPG, 1MB 이하) <input type="file" accept="image/png,image/jpeg" onChange={e => {
            const file = e.target.files[0]; e.target.value = '';
            if (file) run('직인 올리는 중', async () => apply(await post({ op: 'seal', file }), '직인을 등록했습니다. PDF 증명서에 찍힙니다.'));
          }} /></label>
          <span className="portal-role">{state.seal ? '직인 등록됨' : '직인 없음'}</span>
          {state.seal && <button type="button" onClick={() => confirm('직인을 삭제할까요?') && run('삭제 중', async () => apply(await post({ op: 'remove-seal' }), '직인을 삭제했습니다.'))}>직인 삭제</button>}
        </div>
      </div>
    </>}
  </section>;
}
