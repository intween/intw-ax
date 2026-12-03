'use client';
import { useEffect, useRef, useState } from 'react';
import { useWorkspaceSection } from '../../components/WorkspaceShell';

const STATUS = { done: '이식·테스트 완료', partial: '일부 완료', blocked: '외부 결정 필요', out: '범위 밖' };
/** 실제 진행률: 업로드 바이트(XHR upload.onprogress) → 서버 처리(응답 대기) → 완료. */
function call(action, body, onState, { blob = false } = {}) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/rfp/${action}`);
    if (blob) xhr.responseType = 'blob';
    const isForm = body instanceof FormData;
    if (!isForm) xhr.setRequestHeader('content-type', 'application/json');
    xhr.upload.onprogress = e => e.lengthComputable && onState({ phase: '업로드 중', pct: Math.round((e.loaded / e.total) * 100) });
    xhr.upload.onload = () => onState({ phase: '서버에서 처리 중', pct: null });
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
function Progress({ state }) {
  if (!state) return null;
  return <div role="status" aria-live="polite"><div className={`rfp-bar ${state.pct == null ? 'indet' : ''}`}><i style={{ width: `${state.pct ?? 35}%` }} /></div><small className="muted">{state.phase}{state.pct != null ? ` ${state.pct}%` : ''}</small></div>;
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

function CandidateList({ label, rows, values, setValues, describe }) {
  return <fieldset className="rfp-candidates">
    <legend>{label} · {values.length}개 선택</legend>
    {rows.length === 0 && <p className="muted">선택 가능한 항목이 없습니다.</p>}
    {rows.map((row) => <label key={row.id}>
      <input type="checkbox" checked={values.includes(row.id)} onChange={(event) => {
        setValues(event.target.checked ? [...values, row.id] : values.filter((id) => id !== row.id));
      }} /> {describe(row)}
    </label>)}
  </fieldset>;
}

function FillTab({ candidates }) {
  const t = useTask(), file = useRef();
  const [staff, setStaff] = useState([]), [perf, setPerf] = useState([]), [mapping, setMapping] = useState('');
  const form = (extra = {}) => { const f = new FormData(); if (!file.current.files[0]) throw new Error('HWPX 파일을 선택하세요.'); f.set('file', file.current.files[0]); Object.entries(extra).forEach(([k, v]) => f.set(k, v)); return f; };
  const analyze = () => t.run(s => call('analyze', form(), s));
  const fill = preview => t.run(async s => {
    if (staff.length + perf.length === 0) throw new Error('서식에 넣을 자료를 선택하세요.');
    const f = form({ staffIds: JSON.stringify(staff), performanceIds: JSON.stringify(perf), ...(preview ? { preview: '1' } : {}), ...(mapping.trim() ? { mappings: mapping } : {}) });
    const r = await call('fill', f, s);
    if (!preview && r.dataBase64) download(r.dataBase64, r.fileName, 'application/octet-stream');
    return { fill: r };
  });
  const r = t.result;
  return <section className="rfp-card"><h2>HWPX 서식 채우기</h2>
    <p className="muted">4MB 이하의 빈 HWPX 서식을 올리고 채울 자료를 선택하세요.</p>
    <div className="rfp-row"><input ref={file} type="file" accept=".hwpx" aria-label="HWPX 서식 파일" /><button onClick={analyze} disabled={t.busy}>구조 분석</button></div>
    {candidates.pending && <Progress state={{ phase: '인력·실적 조회 중', pct: null }} />}
    {candidates.error && <p className="rfp-err" role="alert">{candidates.error}</p>}
    {candidates.data && <div className="rfp-grid">
      <CandidateList label="재직 인력" rows={candidates.data.staff} values={staff} setValues={setStaff} describe={(row) => [row.name, row.department].filter(Boolean).join(' · ')} />
      <CandidateList label="실적" rows={candidates.data.performance} values={perf} setValues={setPerf} describe={(row) => [row.taskName, row.year].filter(Boolean).join(' · ')} />
    </div>}
    <details><summary>표 매핑 직접 설정</summary>
      <label>표 매핑(JSON 배열)<textarea value={mapping} onChange={e => setMapping(e.target.value)} placeholder="비우면 자동 분류를 사용합니다" /></label>
    </details>
    <div className="rfp-row"><button onClick={() => fill(true)} disabled={t.busy}>미리보기 검증</button><button className="primary" onClick={() => fill(false)} disabled={t.busy}>채워서 내려받기</button></div>
    <Status t={t} />
    {r?.analysis && <><h3>표 {r.analysis.tables.length}개 · 구역 {r.analysis.sections.length}개</h3><table><thead><tr><th>표</th><th>판정</th><th>방식</th><th>크기</th><th>경고</th></tr></thead><tbody>{r.analysis.tables.map(x => <tr key={x.id}><td>{x.id}</td><td>{{ staff: '인력', performance: '실적', unknown: '확인 필요' }[x.kind]}</td><td>{x.mode === 'pairs' ? '라벨형' : '반복표'}</td><td>{x.rowCount}×{x.colCount}</td><td>{x.warnings.join(' ')}</td></tr>)}</tbody></table>
      <h3>제출 서식·요건 후보</h3><ul>{r.requirements.forms.map(f => <li key={f.number + f.title}>서식 {f.number} {f.title} — {f.label} <small className="muted">({f.location})</small></li>)}{r.requirements.requirements.map(q => <li key={q.text}>{q.text} <small className="muted">({q.location} · {q.confirmation})</small></li>)}</ul>{!r.requirements.forms.length && !r.requirements.requirements.length && <p className="muted">추출된 후보가 없습니다. 확인 필요.</p>}</>}
    {r?.fill && <div className={r.fill.downloadBlocked ? 'rfp-err' : 'rfp-ok'}><strong>{r.fill.downloadBlocked ? '다운로드 차단: 선택한 자료 일부가 산출물에 반영되지 않았습니다.' : '검증 통과(재열기 비교)'}</strong>
      <div>채운 셀 {r.fill.report.filledCells} · 채운 행 {r.fill.report.filledRows} · 검증 셀 {r.fill.report.verification.checkedCells} · 초과 {r.fill.report.overflow.length} · 미반영 {r.fill.report.unfilled.length}</div><ul>{r.fill.report.warnings.map(w => <li key={w}>{w}</li>)}</ul></div>}
  </section>;
}

function TextTab() {
  const t = useTask(), one = useRef(), a = useRef(), b = useRef();
  const readText = () => t.run(async s => { const f = new FormData(); if (!one.current.files[0]) throw new Error('파일을 선택하세요.'); f.set('file', one.current.files[0]); return { text: await call('text', f, s) }; });
  const compare = () => t.run(async s => { const f = new FormData(); if (!a.current.files[0] || !b.current.files[0]) throw new Error('기존본과 개정본을 모두 선택하세요.'); f.set('before', a.current.files[0]); f.set('after', b.current.files[0]); return { cmp: await call('compare', f, s) }; });
  const pdf = () => t.run(async s => { download(await call('compare-pdf', t.result.cmp, s, { blob: true }), '제안요청서_개정비교.pdf'); return t.result; });
  const r = t.result;
  return <><section className="rfp-card"><h2>본문 추출 (HWP · HWPX · PDF)</h2><p className="muted">HWP 5의 본문과 텍스트 PDF를 읽습니다. 보호된 HWP와 스캔 PDF는 열 수 없습니다.</p><div className="rfp-row"><input ref={one} type="file" accept=".hwp,.hwpx,.pdf" aria-label="본문 추출 파일" /><button onClick={readText} disabled={t.busy}>추출</button></div>
    {r?.text && <><p>{r.text.kind.toUpperCase()} · {r.text.chars.toLocaleString()}자{r.text.truncated ? ' (앞부분만 표시)' : ''}</p><textarea readOnly value={r.text.text} /></>}</section>
    <section className="rfp-card"><h2>개정 비교</h2><div className="rfp-row"><label>기존본 <input ref={a} type="file" accept=".hwp,.hwpx,.pdf" /></label><label>개정본 <input ref={b} type="file" accept=".hwp,.hwpx,.pdf" /></label><button className="primary" onClick={compare} disabled={t.busy}>비교</button></div>
    <Status t={t} />
    {r?.cmp && <><p>변경률 <strong>{r.cmp.change}%</strong> · 추가 {r.cmp.added}줄 · 삭제 {r.cmp.removed}줄</p><div className="rfp-grid"><div><h3>추가</h3><ol>{r.cmp.newLines.map(l => <li key={l}>{l}</li>)}</ol></div><div><h3>삭제</h3><ol>{r.cmp.oldLines.map(l => <li key={l}>{l}</li>)}</ol></div></div><button onClick={pdf} disabled={t.busy}>비교 PDF 내려받기</button></>}</section></>;
}

const certFields = [
  ['name', '성명'], ['dept', '부서'], ['title', '직위'], ['period', '재직기간'],
  ['sentence', '증명 문구'], ['issued', '발급일'],
];

function CertTab({ candidates }) {
  const t = useTask(), file = useRef();
  const [employeeId, setEmployeeId] = useState('');
  const [sample, setSample] = useState({});
  const issue = () => t.run(async (progress) => {
    if (!file.current.files[0]) throw new Error('양식 HWPX를 선택하세요.');
    const form = new FormData();
    form.set('template', file.current.files[0]);
    form.set('employeeId', employeeId);
    form.set('sample', JSON.stringify(sample));
    const result = await call('certificate', form, progress);
    download(result.dataBase64, result.fileName, 'application/octet-stream');
    return result;
  });
  return <section className="rfp-card">
    <h2>재직증명서</h2>
    <p className="muted">재직 인력의 명부 정보로 증명서를 작성합니다. 개인정보가 비어 있는 전용 양식을 사용하세요.</p>
    <label>재직증명서 양식<input ref={file} type="file" accept=".hwpx" /></label>
    <label>발급 대상 <select value={employeeId} onChange={(event) => setEmployeeId(event.target.value)}>
      <option value="">재직 인력 선택</option>
      {candidates.data?.staff.map((row) => <option key={row.id} value={row.id}>{row.name} {row.department}</option>)}
    </select></label>
    {candidates.pending && <Progress state={{ phase: '재직 명부 조회 중', pct: null }} />}
    {candidates.error && <p className="rfp-err" role="alert">{candidates.error}</p>}
    <p className="muted">양식에서 바꿀 자리의 문구를 그대로 입력하세요.</p>
    <div className="rfp-grid">{certFields.map(([key, label]) => <label key={key}>{label}
      <input maxLength={500} value={sample[key] ?? ''} onChange={(event) => setSample({ ...sample, [key]: event.target.value })} />
    </label>)}</div>
    <div className="rfp-row"><button className="primary" onClick={issue} disabled={t.busy || !employeeId}>발급 및 내려받기</button></div>
    <Status t={t} />
    {t.result && <p className="rfp-ok">{t.result.replaced}곳을 채웠습니다. {t.result.warnings.join(' ')}</p>}
  </section>;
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

function InventoryTab({ inventory }) {
  return <section className="rfp-card"><h2>기능 인벤토리 (Apps Script → Next.js)</h2><table><thead><tr><th>기능</th><th>원본</th><th>상태</th><th>비고</th></tr></thead><tbody>{inventory.map(i => <tr key={i.id}><td>{i.name}</td><td>{i.source}</td><td><span className={`rfp-tag ${i.status}`}>{STATUS[i.status]}</span></td><td>{i.note}</td></tr>)}</tbody></table></section>;
}

const TABS = [['fill', 'HWPX 채우기'], ['text', '본문·개정 비교'], ['cert', '재직증명서'], ['docs', '서류 유효기간'], ['rec', '추천'], ['inv', '인벤토리']];
export default function RfpClient({ inventory, canManage, initialTool }) {
  const [section, setTab] = useWorkspaceSection('tool', 'fill', initialTool);
  const tabs = canManage ? TABS : TABS.filter(([id]) => !['cert', 'docs'].includes(id));
  const tab = tabs.some(([id]) => id === section) ? section : 'fill';
  const candidates = useCandidates(tab === 'fill' || tab === 'cert');
  return <div className="rfp ax-inner">
    <div className="rfp-tabs" role="tablist">{tabs.map(([id, label]) => <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}</button>)}</div>
    {tab === 'fill' && <FillTab candidates={candidates} />}{tab === 'text' && <TextTab />}{tab === 'cert' && <CertTab candidates={candidates} />}{tab === 'docs' && <DocsTab />}{tab === 'rec' && <RecTab />}{tab === 'inv' && <InventoryTab inventory={inventory} />}</div>;
}
