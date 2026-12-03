'use client';
import { useEffect, useRef, useState } from 'react';
import { useWorkspaceSection } from '../../components/WorkspaceShell';
import { convertLegacyHwp } from '../../modules/rfp/browser-convert';
import { suggestedSelection } from '../../modules/rfp/form-suggestions';
import { CERTIFICATE_MARKERS } from '../../modules/rfp/certificate-markers';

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

function Help({ label, children }) {
  return <details className="rfp-help">
    <summary aria-label={`${label} 도움말`}>?</summary>
    <div>{children}</div>
  </details>;
}

function CandidateList({ label, rows, values, setValues, describe }) {
  const [query, setQuery] = useState('');
  const normalized = query.trim().toLowerCase();
  const visible = rows.filter(row => describe(row).toLowerCase().includes(normalized));
  const selected = new Set(values);
  const ordered = [...visible.filter(row => selected.has(row.id)), ...visible.filter(row => !selected.has(row.id))];
  return <fieldset className="rfp-candidates">
    <legend>{label} · {values.length}개 선택</legend>
    <div className="rfp-row">
      <input type="search" placeholder={`${label} 검색`} aria-label={`${label} 검색`} value={query} onChange={e => setQuery(e.target.value)} />
      {values.length > 0 && <button onClick={() => setValues([])}>선택 해제</button>}
    </div>
    {!ordered.length && <p className="muted">{normalized ? '검색 결과가 없습니다.' : '현재 권한으로 선택할 수 있는 자료가 없습니다.'}</p>}
    {ordered.map(row => <label key={row.id}>
      <input type="checkbox" checked={selected.has(row.id)} disabled={values.length >= 50 && !selected.has(row.id)} onChange={event => {
        setValues(event.target.checked ? [...values, row.id] : values.filter(id => id !== row.id));
      }} /> {describe(row)}
    </label>)}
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

function FillTab({ candidates, previous, remember }) {
  const setup = useTask(), apply = useTask(), suggest = useTask();
  const [source, setSource] = useState(null), [template, setTemplate] = useState(null);
  const [analysis, setAnalysis] = useState(null), [title, setTitle] = useState('');
  const [staff, setStaff] = useState([]), [perf, setPerf] = useState([]), [mapping, setMapping] = useState('');
  const [notice, setNotice] = useState('');
  const busy = setup.busy || apply.busy || suggest.busy;
  const prepareForm = (doc, extra = {}) => {
    const form = new FormData();
    form.set('file', doc);
    Object.entries(extra).forEach(([key, value]) => form.set(key, value));
    return form;
  };
  const withServerSize = (doc) => {
    if (doc.size > 4 * 1024 * 1024) throw new Error('변환본은 내려받을 수 있습니다. 서식을 채우려면 필요한 쪽만 남긴 4MB 이하 문서를 올려 주세요.');
    return doc;
  };
  const open = () => setup.run(async progress => {
    const doc = /\.hwp$/i.test(source.name) ? await convertLegacyHwp(source, progress) : source;
    setTemplate(doc);
    const result = await call('analyze', prepareForm(withServerSize(doc)), progress);
    setAnalysis(result);
    remember({ source, template: doc, analysis: result });
    return result;
  });
  const pickRecommendations = () => suggest.run(async progress => {
    const recommendation = await call('recommend', {
      name: title.trim() || template.name,
      body: analysis.recommendationText,
    }, progress);
    const selection = suggestedSelection(analysis.analysis.tables, recommendation);
    if (!selection.staff.length && !selection.performance.length) {
      throw new Error('이 서식에서 추천을 적용할 빈 표를 찾지 못했거나 유사 자료가 없습니다. 사업명을 입력하거나 표 매핑을 검토해 주세요.');
    }
    setStaff(selection.staff);
    setPerf(selection.performance);
    apply.setResult(null);
    setNotice(`인력 ${selection.staff.length}명, 실적 ${selection.performance.length}건을 선택했습니다. 요건 충족 여부와 제출 건수를 검토해 주세요.`);
    return recommendation;
  });
  const fill = preview => apply.run(async progress => {
    const form = prepareForm(withServerSize(template), {
      staffIds: JSON.stringify(staff), performanceIds: JSON.stringify(perf),
      ...(preview ? { preview: '1' } : {}), ...(mapping.trim() ? { mappings: mapping } : {}),
    });
    const result = await call('fill', form, progress);
    if (!preview && result.dataBase64) download(result.dataBase64, result.fileName, 'application/octet-stream');
    return result;
  });

  function changeFile(file) {
    setSource(file);
    setTemplate(null);
    setAnalysis(null);
    setStaff([]);
    setPerf([]);
    setMapping('');
    setNotice('');
    apply.setResult(null);
    suggest.setResult(null);
  }

  function restore() {
    changeFile(previous.source);
    setTemplate(previous.template);
    setAnalysis(previous.analysis);
  }

  const eligible = Boolean(template && analysis && staff.length + perf.length);
  const result = apply.result;
  return <section className="rfp-card">
    <div className="rfp-heading"><h2>서식 분석 및 자동 채우기</h2><Help label="HWP 변환">
      <p>일반 HWP 5.0~5.1은 이 브라우저 안에서 HWPX로 바꿉니다. 원본은 변환 서버에 보내지 않습니다. 분석과 채우기에는 변환본을 사용합니다. 변환 후 도형·쪽 배치·글꼴은 한컴에서 원본과 비교하세요.</p>
    </Help></div>
    <p className="muted">HWP 또는 HWPX 서식을 열고, 분석 결과에 맞춰 인력과 실적을 선택하세요.</p>
    <FileDrop formats={['hwp', 'hwpx']} label="HWP 또는 HWPX 서식 파일" file={source} disabled={busy} select={changeFile} />
    <div className="rfp-row">
      {previous && previous.source !== source && <button type="button" disabled={busy} onClick={restore}>직전 서식 다시 열기</button>}
      <button className="primary" onClick={open} disabled={busy || !source}>{/\.hwp$/i.test(source?.name || '') ? 'HWPX로 변환하고 분석' : '서식 분석'}</button>
      {template && template !== source && <button onClick={() => download(template, template.name)}>변환 HWPX 내려받기</button>}
    </div>
    <Status t={setup} />
    {analysis && <>
      <section className="rfp-step">
        <h3>추천으로 자료 선택</h3>
        <label>공고·사업명 <input value={title} maxLength={150} onChange={event => setTitle(event.target.value)} placeholder="문서에 적힌 사업명 또는 핵심 키워드" /></label>
        <div className="rfp-row">
          <button className="primary" onClick={pickRecommendations} disabled={busy}>추천 자료 자동 선택</button>
          <Help label="추천 자료"><p>사업명과 문서 본문을 바탕으로 유사 실적을 찾고, 재직 인력을 확인된 정보와 근속 기준으로 정렬합니다. 채울 수 있는 빈 행만큼 선택하며 경력요건의 충족을 보증하지 않습니다.</p></Help>
        </div>
        {notice && <p className="rfp-ok" role="status">{notice}</p>}
        <Status t={suggest} />
        {candidates.pending && <Progress state={{ phase: '인력·실적 조회 중', pct: null }} />}
        {candidates.error && <p className="rfp-err" role="alert">{candidates.error}</p>}
        {candidates.data && <div className="rfp-grid">
          <CandidateList label="재직 인력" rows={candidates.data.staff} values={staff} setValues={value => { setStaff(value); apply.setResult(null); }} describe={row => [row.name, row.department].filter(Boolean).join(' · ')} />
          <CandidateList label="실적" rows={candidates.data.performance} values={perf} setValues={value => { setPerf(value); apply.setResult(null); }} describe={row => [row.taskName || '제목 미기재', row.year].filter(Boolean).join(' · ')} />
        </div>}
      </section>
      <details className="rfp-mapping"><summary>표 매핑 직접 설정</summary>
        <div className="rfp-row"><button onClick={() => setMapping(JSON.stringify(analysis.analysis.tables.map(({ id, kind, mode, headerRow, columns, pairs }) =>
          ({ id, kind, mode, headerRow, columns, pairs })), null, 2))}>분석 결과 불러오기</button>
          <Help label="표 매핑"><p>자동 판정이 맞지 않을 때만 사용하세요. 표 ID는 아래 분석 결과에 있습니다. 종류는 인력 staff 또는 실적 performance이며 머리글 행과 열 번호는 0부터 시작합니다. JSON을 지우면 자동 매핑을 사용합니다.</p></Help></div>
        <label>표 매핑(JSON 배열)<textarea value={mapping} onChange={event => { setMapping(event.target.value); apply.setResult(null); }} placeholder="비우면 자동 매핑을 사용합니다" /></label>
      </details>
      <details><summary>분석 결과 · 표 {analysis.analysis.tables.length}개</summary>
        <div className="table-wrap"><table><thead><tr><th>표 ID</th><th>종류</th><th>방식</th><th>빈 자리</th><th>확인 사항</th></tr></thead><tbody>
          {analysis.analysis.tables.map(table => <tr key={table.id}><td>{table.id}</td>
            <td>{{ staff: '인력', performance: '실적', unknown: '확인 필요' }[table.kind]}</td>
            <td>{table.mode === 'pairs' ? '라벨형' : '반복표'}</td><td>{table.availableRows}</td><td>{table.warnings.join(' ')}</td></tr>)}
        </tbody></table></div>
        {!!analysis.requirements.forms.length && <ul>{analysis.requirements.forms.map(form => <li key={form.number + form.title}>{form.title} · {form.label}</li>)}</ul>}
        {!!analysis.requirements.requirements.length && <ul>{analysis.requirements.requirements.map(req => <li key={req.text}>{req.text}</li>)}</ul>}
      </details>
      <div className="rfp-row">
        <button onClick={() => fill(true)} disabled={busy || !eligible}>채우기 검증</button>
        <button className="primary" onClick={() => fill(false)} disabled={busy || !eligible}>채워서 내려받기</button>
        {!eligible && <span className="muted">추천을 적용하거나 인력·실적을 하나 이상 선택하세요.</span>}
      </div>
      <Status t={apply} />
      {result && <div className={result.downloadBlocked ? 'rfp-err' : 'rfp-ok'}>
        <strong>{result.downloadBlocked ? '일부 자료가 미반영되어 다운로드를 보류했습니다.' : '산출물 재열기 검증 통과'}</strong>
        <div>채운 셀 {result.report.filledCells} · 채운 행 {result.report.filledRows} · 검증 셀 {result.report.verification.checkedCells} · 초과 {result.report.overflow.length} · 미반영 {result.report.unfilled.length}</div>
        {result.downloadBlocked && <p>선택 건수를 줄이거나 분석 결과에서 표 종류와 빈 행을 확인해 주세요.</p>}
        <ul>{result.report.warnings.map(warning => <li key={warning}>{warning}</li>)}</ul>
      </div>}
    </>}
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
  const t = useTask();
  const [employeeId, setEmployeeId] = useState(''), [search, setSearch] = useState('');
  const [template, setTemplate] = useState(null), [sample, setSample] = useState({});
  const [custom, setCustom] = useState(false);
  const staff = candidates.data?.staff ?? [];
  const people = staff.filter(row => row.id === employeeId || [row.name, row.department].join(' ').includes(search.trim()));
  const selected = staff.find(row => row.id === employeeId);
  const prepare = () => t.run(async progress => {
    let document = template;
    if (!document) {
      progress({ phase: '기본 양식 준비 중', pct: null });
      const response = await fetch('/rfp/employment-template.hwpx');
      if (!response.ok) throw new Error('기본 양식을 가져오지 못했습니다.');
      document = new File([await response.blob()], '재직증명서_기본_양식.hwpx');
    }
    if (/\.hwp$/i.test(document.name)) document = await convertLegacyHwp(document, progress);
    const form = new FormData();
    form.set('template', document);
    form.set('employeeId', employeeId);
    form.set('sample', JSON.stringify(custom ? sample : CERTIFICATE_MARKERS));
    return call('certificate', form, progress);
  });
  return <section className="rfp-card">
    <div className="rfp-heading"><h2>재직증명서 자동 작성</h2><Help label="증명서 자동 작성">
      <p>명부의 성명, 부서, 직위, 입사일과 발급일을 자동 입력합니다. 기본 양식은 검토용이며 제출 전에 회사 확인과 날인이 필요합니다.</p>
    </Help></div>
    <label>인력 검색 <input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="이름 또는 부서" /></label>
    <label>발급 대상 <select value={employeeId} disabled={t.busy} onChange={event => { setEmployeeId(event.target.value); t.setResult(null); }}>
      <option value="">재직 인력 선택</option>
      {people.map(row => <option key={row.id} value={row.id}>{row.name} · {row.department || '부서 미기재'}</option>)}
    </select></label>
    {selected && <p className="rfp-ok" role="status">{selected.name}{selected.department ? ` · ${selected.department}` : ''}의 명부 정보로 작성합니다.</p>}
    {candidates.pending && <Progress state={{ phase: '재직 명부 조회 중', pct: null }} />}
    {candidates.error && <p className="rfp-err" role="alert">{candidates.error}</p>}
    <details className="rfp-mapping"><summary>회사 양식 사용 (선택)</summary>
      <FileDrop formats={['hwp', 'hwpx']} label="회사 양식 파일" file={template} disabled={t.busy}
        select={document => { setTemplate(document); t.setResult(null); }} />
      {template && <button type="button" disabled={t.busy} onClick={() => {
        setTemplate(null); setCustom(false); t.setResult(null);
      }}>기본 양식 사용</button>}
      <p>양식의 <code>{'{{성명}}'}</code> 같은 표식을 자동 인식합니다. 기존 샘플 문구는 아래에서 연결할 수 있습니다.</p>
      <div className="rfp-row">
        <a href="/rfp/employment-template.hwpx" download>기본 표식 양식 받기</a>
        <Help label="회사 양식"><p>성명, 부서, 직위, 재직기간, 증명문구, 발급일을 이중 중괄호로 감싸 개별 자리로 배치하세요. 샘플에 실제 개인정보가 들어 있는 양식은 제거한 뒤 사용하세요.</p></Help>
      </div>
      {template && <label className="rfp-row"><input type="checkbox" checked={custom} onChange={event => {
        setCustom(event.target.checked); t.setResult(null);
      }} /> 기존 양식의 샘플 문구 직접 지정</label>}
      {custom && <div className="rfp-grid">{certFields.map(([key, label]) => <label key={key}>{label}
        <input maxLength={500} value={sample[key] ?? ''} onChange={event => {
          setSample({ ...sample, [key]: event.target.value }); t.setResult(null);
        }} />
      </label>)}</div>}
    </details>
    <div className="rfp-row">
      <button className="primary" onClick={prepare} disabled={t.busy || !employeeId}>자동 채우고 검증</button>
      {t.result && <button onClick={() => download(t.result.dataBase64, t.result.fileName, 'application/hwp+zip')}>작성된 HWPX 내려받기</button>}
    </div>
    <Status t={t} />
    {t.result && <p className="rfp-ok" role="status">{t.result.replaced}곳을 채웠습니다. 제출 전 한컴에서 성명과 재직기간을 확인하세요. {t.result.warnings.join(' ')}</p>}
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

const TABS = [['fill', 'HWP 변환·서식 채우기'], ['text', '본문·개정 비교'], ['cert', '재직증명서'], ['docs', '서류 유효기간'], ['rec', '추천'], ['inv', '인벤토리']];
export default function RfpClient({ inventory, canManage, initialTool }) {
  const [section, setTab] = useWorkspaceSection('tool', 'fill', initialTool);
  const [previous, remember] = useState(null);
  const tabs = canManage ? TABS : TABS.filter(([id]) => !['cert', 'docs'].includes(id));
  const tab = tabs.some(([id]) => id === section) ? section : 'fill';
  const candidates = useCandidates(tab === 'fill' || tab === 'cert');
  return <div className="rfp ax-inner">
    <div className="rfp-tabs" role="tablist">{tabs.map(([id, label]) => <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}</button>)}</div>
    {tab === 'fill' && <FillTab candidates={candidates} previous={previous} remember={remember} />}{tab === 'text' && <TextTab />}{tab === 'cert' && <CertTab candidates={candidates} />}{tab === 'docs' && <DocsTab />}{tab === 'rec' && <RecTab />}{tab === 'inv' && <InventoryTab inventory={inventory} />}</div>;
}
