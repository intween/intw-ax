'use client';
import { useEffect, useRef, useState } from 'react';
import { useWorkspaceSection } from '../../components/WorkspaceShell';
import { convertLegacyHwp } from '../../modules/rfp/browser-convert';
import { hwpxToPdf } from '../../modules/rfp/browser-pdf';
import { suggestedSelection } from '../../modules/rfp/form-suggestions';
import { useDisplay } from '../../lib/use-display';
import { needsSkeleton, restoreBinaries, serverCopy } from '../../modules/rfp/skeleton';
import { excludeReason } from '../../modules/rfp/recommend';
import { EvalPanel } from './Evaluation';
import { OrgEditor } from './OrgEditor';
import { PlanTab, SampleBar } from './PlanTab';
import { useSaver, WorkBar, WorksTab } from './Works';

/** 실제 진행률: 업로드 바이트(XHR upload.onprogress) → 서버 처리(응답 대기) → 완료. */
function call(action, body, onState, { blob = false, eta = null } = {}) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/rfp/${action}`);
    if (blob) xhr.responseType = 'blob';
    const isForm = body instanceof FormData;
    if (!isForm) xhr.setRequestHeader('content-type', 'application/json');
    xhr.upload.onprogress = e => e.lengthComputable && onState({ phase: '업로드 중', pct: Math.round((e.loaded / e.total) * 100) });
    xhr.upload.onload = () => onState({ phase: eta ? `서버에서 처리 중 · 예상 약 ${eta}초` : '서버에서 처리 중', pct: null });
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
/** 진행 막대. 작업이 이어지는 동안 경과 시간을 함께 보인다(예상 시간은 phase 문구에 담는다). */
function Progress({ state }) {
  const active = !!state, [started, setStarted] = useState(0), [now, setNow] = useState(0);
  useEffect(() => {
    if (!active) { setStarted(0); return undefined; }
    const t0 = Date.now(); setStarted(t0); setNow(t0);
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  if (!state) return null;
  const elapsed = started ? Math.max(0, Math.round((now - started) / 1000)) : 0;
  return <div role="status" aria-live="polite"><div className={`rfp-bar ${state.pct == null ? 'indet' : ''}`}><i style={{ width: `${state.pct ?? 35}%` }} /></div><small className="muted">{state.phase}{state.pct != null ? ` ${state.pct}%` : ''}{elapsed >= 2 ? ` · 경과 ${elapsed}초` : ''}</small></div>;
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

/** 선택 목록. board=true면 '후보 | 선택됨' 두 칸에서 끌어 옮기고(선택됨 안에서 순서 바꿈 = 채우는 순서), 아니면 체크 목록.
 *  버튼(추가 →/← 빼기/위·아래)으로도 모두 할 수 있다. 전체 선택·선택 해제는 검색으로 걸러진 항목에만 적용한다. */
function CandidateList({ label, rows, values, setValues, describe, reasons, excluded, board = false, max = 50 }) {
  const [query, setQuery] = useState(''), [drag, setDrag] = useState(null);
  const mime = `application/x-rfp-${label}`; // 목록마다 달라서 다른 목록·조직도 칩이 떨어져도 무시된다
  const normalized = query.trim().toLowerCase();
  const visible = rows.filter(row => describe(row).toLowerCase().includes(normalized));
  const selected = new Set(values), byId = new Map(rows.map(row => [row.id, row]));
  const chosen = values.map(id => byId.get(id)).filter(Boolean);
  const pool = visible.filter(row => !selected.has(row.id));
  const room = Math.max(0, max - values.length);
  const add = (id, at) => {
    if (!byId.has(id) || selected.has(id) || values.length >= max) return;
    const next = [...values]; next.splice(at ?? next.length, 0, id); setValues(next);
  };
  const remove = id => setValues(values.filter(x => x !== id));
  const move = (id, to) => { const rest = values.filter(x => x !== id); rest.splice(Math.max(0, Math.min(rest.length, to)), 0, id); setValues(rest); };
  const selectAll = () => setValues([...values, ...pool.filter(row => !excluded?.[row.id]).slice(0, room).map(row => row.id)]);
  const clearVisible = () => { const hide = new Set(visible.map(row => row.id)); setValues(values.filter(id => !hide.has(id))); };
  const allowed = pool.filter(row => !excluded?.[row.id]).length;
  const drop = (to, at) => event => {
    event.preventDefault();
    const id = drag?.id ?? rows.find(row => String(row.id) === event.dataTransfer.getData(mime))?.id; setDrag(null);
    if (id === undefined || !byId.has(id)) return;
    if (to === 'chosen') (selected.has(id) ? move(id, at ?? values.length) : add(id, at));
    else remove(id);
  };
  const over = event => event.preventDefault();
  const renderItem = (row, mode, index) => {
    const note = excluded?.[row.id];
    return <li key={row.id} className={`rfp-pick${note ? ' rfp-excluded' : ''}${drag?.id === row.id ? ' dragging' : ''}`} draggable
      onDragStart={event => { setDrag({ id: row.id }); event.dataTransfer.setData(mime, String(row.id)); event.dataTransfer.effectAllowed = 'move'; }}
      onDragEnd={() => setDrag(null)} onDragOver={mode === 'chosen' ? over : undefined} onDrop={mode === 'chosen' ? event => { event.stopPropagation(); drop('chosen', index)(event); } : undefined}>
      <span className="rfp-pick-text">{mode === 'chosen' && <b>{index + 1}. </b>}{describe(row)}{note && <em className="rfp-pick-note"> {note}</em>}
        {mode === 'chosen' && reasons?.[row.id] && <small className="muted rfp-why">이유: {reasons[row.id].join(' · ')}</small>}</span>
      <span className="rfp-pick-btns">
        {mode === 'chosen' ? <>
          <button type="button" aria-label={`${describe(row)} 위로`} disabled={index === 0} onClick={() => move(row.id, index - 1)}>▲</button>
          <button type="button" aria-label={`${describe(row)} 아래로`} disabled={index === chosen.length - 1} onClick={() => move(row.id, index + 1)}>▼</button>
          <button type="button" aria-label={`${describe(row)} 빼기`} onClick={() => remove(row.id)}>← 빼기</button></>
          : <button type="button" aria-label={`${describe(row)} 추가`} disabled={values.length >= max} onClick={() => add(row.id)}>추가 →</button>}
      </span>
    </li>;
  };
  const toolbar = <div className="rfp-pick-bar">
    <input type="search" className="rfp-search" placeholder={`${label} 검색`} aria-label={`${label} 검색`} value={query} onChange={e => setQuery(e.target.value)} />
    <div className="rfp-row rfp-tight">
      <button type="button" onClick={selectAll} disabled={!allowed || !room}>전체 선택{normalized ? ' (검색 결과)' : ''}</button>
      <button type="button" onClick={clearVisible} disabled={!visible.some(row => selected.has(row.id))}>선택 해제{normalized ? ' (검색 결과)' : ''}</button>
    </div>
  </div>;
  const count = <legend>{label} · {values.length} / {rows.length}개 선택{normalized ? ` · 검색 결과 ${visible.length}개` : ''}</legend>;
  if (board) return <fieldset className="rfp-candidates rfp-board-box">
    {count}{toolbar}
    <div className="rfp-board2">
      <div onDragOver={over} onDrop={drop('pool')}><h4>후보 <small className="muted">{pool.length}</small></h4>
        <ul className="rfp-picks">{pool.map(row => renderItem(row, 'pool'))}
          {!pool.length && <li className="muted">{normalized ? '검색 결과가 없습니다.' : rows.length ? '모두 선택했습니다.' : '현재 권한으로 선택할 수 있는 자료가 없습니다.'}</li>}</ul></div>
      <div onDragOver={over} onDrop={drop('chosen')}><h4>선택됨 <small className="muted">채우는 순서</small></h4>
        <ul className="rfp-picks">{chosen.map((row, index) => renderItem(row, 'chosen', index))}
          {!chosen.length && <li className="muted">왼쪽에서 끌어 오거나 ‘추가 →’를 누르세요.</li>}</ul></div>
    </div>
  </fieldset>;
  const ordered = [...visible.filter(row => selected.has(row.id)), ...visible.filter(row => !selected.has(row.id))];
  return <fieldset className="rfp-candidates">
    {count}{toolbar}
    {!ordered.length && <p className="muted">{normalized ? '검색 결과가 없습니다.' : '현재 권한으로 선택할 수 있는 자료가 없습니다.'}</p>}
    {ordered.map(row => <div key={row.id} className={excluded?.[row.id] ? 'rfp-excluded' : ''}><label>
      <input type="checkbox" checked={selected.has(row.id)} disabled={values.length >= max && !selected.has(row.id)} onChange={event => {
        setValues(event.target.checked ? [...values, row.id] : values.filter(id => id !== row.id));
      }} /> {describe(row)}{excluded?.[row.id] && <em className="rfp-pick-note"> {excluded[row.id]}</em>}
    </label>{selected.has(row.id) && reasons?.[row.id] && <small className="muted rfp-why">이유: {reasons[row.id].join(' · ')}</small>}</div>)}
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

function FillTab({ candidates, previous, remember, handoff, onContinue }) {
  const setup = useTask(), apply = useTask(), suggest = useTask(), display = useDisplay();
  const saver = useSaver(), formSaver = useSaver(), [arrived, setArrived] = useState(null);
  // 다른 탭·작업함에서 넘겨받은 파일을 서식으로 연다.
  useEffect(() => { if (handoff?.tool === 'fill') { changeFile(handoff.file); setArrived(handoff.file.name); } }, [handoff]); // eslint-disable-line react-hooks/exhaustive-deps
  const [source, setSource] = useState(null), [template, setTemplate] = useState(null);
  const [analysis, setAnalysis] = useState(null), [title, setTitle] = useState(''), autoTitle = useRef('');
  const [staff, setStaff] = useState([]), [perf, setPerf] = useState([]), [mapping, setMapping] = useState('');
  const [notice, setNotice] = useState('');
  const [why, setWhy] = useState(null), [orgPlan, setOrgPlan] = useState(null), [evalData, setEvalData] = useState(null);
  const planTask = useTask(), evalTask = useTask();
  const busy = setup.busy || apply.busy || suggest.busy || planTask.busy || evalTask.busy;
  const prepareForm = (doc, extra = {}) => {
    const form = new FormData();
    form.set('file', doc);
    Object.entries(extra).forEach(([key, value]) => form.set(key, value));
    return form;
  };
  // 1MB가 넘는 HWPX는 그림을 뺀 뼈대만 서버로 보내고, 받은 결과에 이 브라우저가 그림을 다시 넣는다.
  const withPictures = async (b64) => {
    const filled = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    return !needsSkeleton(template) ? filled : restoreBinaries(filled, new Uint8Array(await template.arrayBuffer()));
  };
  const open = () => setup.run(async progress => {
    const doc = /\.hwp$/i.test(source.name) ? await convertLegacyHwp(source, progress) : source;
    setTemplate(doc);
    const result = await call('analyze', prepareForm(await serverCopy(doc)), progress, { eta: 10 });
    setAnalysis(result);
    // 사업명 칸이 비어 있으면 문서에서 읽은 사업명을 넣어 둔다(추천·채우기가 이 이름을 쓴다).
    if (result.projectName && result.projectName.length >= 6) {
      // 사람이 쓴 이름은 그대로 두고, 이전 문서에서 자동으로 넣은 이름이거나 비어 있으면 새 문서의 사업명으로 바꾼다.
      const previousAuto = autoTitle.current; autoTitle.current = result.projectName;
      setTitle(current => !current.trim() || current === previousAuto ? result.projectName : current);
    } else {
      const previousAuto = autoTitle.current; autoTitle.current = '';
      if (previousAuto) setTitle(current => current === previousAuto ? '' : current);
    }
    remember({ source, template: doc, analysis: result });
    // 처음 연 문서는 작업함에 둔다(HWP면 변환본). 예시·작업함에서 가져온 문서는 이미 저장소에 있다.
    if (!['sample', 'work'].includes(source.origin)) saver.save({ kind: 'rfp', data: doc, name: doc.name, note: doc !== source ? `원본 ${source.name}에서 변환` : '서식 채우기에서 연 문서' });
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
    setOrgPlan(null);
    setWhy({
      staff: selection.staff.map(id => { const p = recommendation.people.find(x => x.id === id); return { id, name: p?.name || '인력', reasons: p?.reasons || [] }; }),
      performance: selection.performance.map(id => { const m = recommendation.matches.find(x => x.id === id); return { id, name: m?.taskName || '실적', reasons: m?.reasons || [], score: m?.scorePct }; }),
    });
    apply.setResult(null);
    setNotice(`인력 ${selection.staff.length}명, 실적 ${selection.performance.length}건을 선택했습니다. 요건 충족 여부와 제출 건수를 검토해 주세요.`);
    return recommendation;
  });
  // 표 분류기 제안: 확인 필요 표 하나를 인력·실적 표로 지정한다(기존 매핑 JSON이 있으면 그 위에, 없으면 분석 결과 위에 한 표만 바꿈).
  const useSuggestion = table => {
    let base;
    try { base = mapping.trim() ? JSON.parse(mapping) : null; } catch { base = null; }
    base ||= analysis.analysis.tables.map(({ id, kind, mode, headerRow, columns, pairs }) => ({ id, kind, mode, headerRow, columns, pairs }));
    const { kind, mode, headerRow, columns, pairs } = table.suggestion;
    setMapping(JSON.stringify(base.map(item => item.id === table.id ? { id: table.id, kind, mode, headerRow, columns, pairs } : item), null, 2));
    apply.setResult(null);
    setNotice(`${table.id} 표를 ${table.suggestion.label} 표로 채우도록 지정했습니다. '채우기 검증'으로 확인하세요.`);
  };
  // 채운 서식은 HWPX로 작업함에 남긴다(PDF로 받았어도 이어서 고칠 수 있게).
  const keepForm = (bytes, name, count = perf.length) => formSaver.save({ kind: 'form', data: bytes, name, note: `제안요청서 ${template.name} · 인력 ${staff.length}명 · 실적 ${count}건` });
  // format: 'hwpx'는 채운 파일 그대로, 'pdf'는 채운 HWPX를 이 브라우저에서 쪽 이미지 PDF로 바꿔 내려받는다.
  const fill = (preview, format = 'hwpx', perfIds = perf) => apply.run(async progress => {
    const usePlan = orgPlan || apply.result?.plan;
    const form = prepareForm(await serverCopy(template), {
      staffIds: JSON.stringify(staff), performanceIds: JSON.stringify(perfIds), format,
      ...(title.trim().length >= 6 ? { projectName: title.trim() } : {}),
      ...(usePlan ? { plan: JSON.stringify(usePlan) } : {}),
      ...(preview ? { preview: '1' } : {}), ...(mapping.trim() ? { mappings: mapping } : {}),
    });
    // 예상 시간: Claude 작성안을 새로 만들 때 약 40초, 규칙 작성안·재사용이면 약 8초(PDF는 쪽당 1초 정도 더).
    const eta = (!usePlan && staff.length && analysis?.aiPlan ? 40 : 8) + (format === 'pdf' && !preview ? 20 : 0);
    const result = await call('fill', form, progress, { eta });
    if (!preview && result.dataBase64) {
      const bytes = await withPictures(result.dataBase64);
      if (format === 'pdf') {
        const pdf = await hwpxToPdf(bytes, progress);
        progress(null);
        download(new Blob([pdf.bytes], { type: 'application/pdf' }), result.fileName.replace(/\.hwpx$/i, '') + '.pdf');
        if (!result.report.sensitive) keepForm(bytes, result.fileName, perfIds.length);
        return { ...result, saved: `PDF ${pdf.pages}쪽` };
      }
      download(new Blob([bytes], { type: 'application/hwp+zip' }), result.fileName);
      if (!result.report.sensitive) keepForm(bytes, result.fileName, perfIds.length);
      return { ...result, saved: 'HWPX' };
    }
    return result;
  });

  function changeFile(file) {
    setArrived(null);
    setSource(file);
    setTemplate(null);
    setAnalysis(null);
    setStaff([]);
    setPerf([]);
    setMapping('');
    setNotice('');
    setWhy(null);
    setOrgPlan(null);
    setEvalData(null);
    apply.setResult(null);
    suggest.setResult(null);
    planTask.setResult(null);
    evalTask.setResult(null);
  }

  function restore() {
    changeFile(previous.source);
    setTemplate(previous.template);
    setAnalysis(previous.analysis);
  }

  const eligible = Boolean(template && analysis && staff.length + perf.length);
  const whyMap = { staff: Object.fromEntries((why?.staff || []).map(x => [x.id, x.reasons])), performance: Object.fromEntries((why?.performance || []).map(x => [x.id, x.reasons])) };
  // 완료되지 않은 실적(종료일이 오늘 이후·'진행중'·이번 제안요청서 사업)은 추천에서 빠지고, 목록에는 회색으로 남아 직접 추가할 수 있다.
  const ownNames = [title.trim(), String(template?.name || '').replace(/\.(hwpx?|pdf)$/i, '').replace(/제안\s*요청서/g, '').trim()].filter(Boolean);
  const excludedMap = Object.fromEntries((candidates.data?.performance || []).map(row => [row.id, excludeReason(row, { ownNames })]).filter(([, reason]) => reason));
  const makePlan = () => planTask.run(async progress => {
    const form = prepareForm(await serverCopy(template), { staffIds: JSON.stringify(staff), performanceIds: JSON.stringify(perf) });
    const out = await call('team-plan', form, progress, { eta: analysis?.aiPlan ? 40 : 8 });
    setOrgPlan(out.plan);
    apply.setResult(null);
    return out;
  });
  const evaluate = () => evalTask.run(async progress => {
    const out = await call('evaluate', { name: title.trim() || template.name, body: analysis.recommendationText, criteria: analysis.evaluation?.criteria || [], totalPoints: analysis.evaluation?.totalPoints }, progress);
    setEvalData(out);
    return out;
  });
  // 체크리스트에서 고른 실적으로 곧바로 서식을 채워 내려받는다.
  const applyEvaluation = ids => { setPerf(ids); fill(false, 'hwpx', ids); };
  const result = apply.result;
  return <section className="rfp-card">
    <div className="rfp-heading"><h2>서식 분석 및 자동 채우기</h2><Help label="HWP 변환">
      <p>일반 HWP 5.0~5.1은 이 브라우저 안에서 HWPX로 바꿉니다. 원본은 변환 서버에 보내지 않습니다. 분석과 채우기에는 변환본을 사용합니다. 변환 후 도형·쪽 배치·글꼴은 한컴에서 원본과 비교하세요.</p>
    </Help></div>
    <p className="muted">HWP 또는 HWPX 서식을 열고, 분석 결과에 맞춰 인력과 실적을 선택하세요.</p>
    {arrived && <p className="rfp-handoff" role="status">‘{arrived}’을(를) 가져왔습니다. 아래 버튼으로 분석하세요.</p>}
    <WorkBar kinds="rfp" disabled={busy} onPick={changeFile} />
    <SampleBar kind="rfp" disabled={busy} onPick={changeFile} />
    <FileDrop formats={['hwp', 'hwpx']} label="HWP 또는 HWPX 서식 파일" file={source} disabled={busy} select={changeFile} />
    <div className="rfp-row">
      {previous && previous.source !== source && <button type="button" disabled={busy} onClick={restore}>직전 서식 다시 열기</button>}
      <button className="primary" onClick={open} disabled={busy || !source}>{/\.hwp$/i.test(source?.name || '') ? 'HWPX로 변환하고 분석' : '서식 분석'}</button>
      {template && template !== source && <button onClick={() => download(template, template.name)}>변환 HWPX 내려받기</button>}
    </div>
    <Status t={setup} />
    {analysis && <div className="rfp-next">
      {saver.view}
      <button type="button" onClick={() => onContinue('plan', 'rfp', template)} disabled={busy}>→ 이 제안요청서로 세부계획안 작성</button>
    </div>}
    {analysis && <>
      <section className="rfp-step">
        <h3>추천으로 자료 선택</h3>
        <label>공고·사업명 <input value={title} maxLength={150} onChange={event => setTitle(event.target.value)} placeholder="문서에 적힌 사업명 또는 핵심 키워드" /></label>
        <div className="rfp-row">
          <button className="primary" onClick={pickRecommendations} disabled={busy}>추천 자료 자동 선택</button>
          <Help label="추천 자료"><p>사업명과 문서 본문을 바탕으로 유사 실적을 찾고, 재직 인력을 확인된 정보와 근속 기준으로 정렬합니다. 채울 수 있는 빈 행만큼 선택하며 경력요건의 충족을 보증하지 않습니다.</p></Help>
        </div>
        {notice && <p className="rfp-ok" role="status">{notice}</p>}
        {why && <details className="rfp-why-box" open><summary>선택한 이유 · 인력 {why.staff.length}명 · 실적 {why.performance.length}건</summary>
          <h4>인력</h4><ul className="rfp-why-list">{why.staff.map(x => <li key={x.id}><strong>{x.name}</strong> — {x.reasons.join(' · ') || '재직 인력 순서'}</li>)}</ul>
          <h4>실적</h4><ul className="rfp-why-list">{why.performance.map(x => <li key={x.id}><strong>{x.name}</strong>{x.score != null ? ` (${x.score}점)` : ''} — {x.reasons.join(' · ') || '유사도 순'}</li>)}</ul></details>}
        <Status t={suggest} />
        {candidates.pending && <Progress state={{ phase: '인력·실적 조회 중', pct: null }} />}
        {candidates.error && <p className="rfp-err" role="alert">{candidates.error}</p>}
        {candidates.data && <div className="rfp-grid">
          <CandidateList label="재직 인력" rows={candidates.data.staff} values={staff} setValues={value => { setStaff(value); setOrgPlan(null); apply.setResult(null); }} reasons={whyMap.staff} board describe={row => [row.name, row.department].filter(Boolean).join(' · ')} />
          <CandidateList label="실적" rows={candidates.data.performance} values={perf} setValues={value => { setPerf(value); apply.setResult(null); }} reasons={whyMap.performance} board excluded={excludedMap} describe={row => [row.taskName || '제목 미기재', row.year].filter(Boolean).join(' · ')} />
        </div>}
      </section>
      <section className="rfp-step">
        <h3>평가기준으로 실적 고르기</h3>
        <p className="muted">{analysis.evaluation?.found ? `제안요청서에서 수행실적 평가요소 ${analysis.evaluation.criteria.length}개를 찾았습니다. 배점이 높아지도록 실적을 고르고, 근거와 예상 점수를 보여 드립니다.` : '제안요청서에서 수행실적 평가기준(배점)을 찾지 못했습니다. 비슷한 실적 순으로 후보를 보여 드립니다.'}</p>
        <div className="rfp-row"><button className="primary" onClick={evaluate} disabled={busy}>평가기준 분석</button></div>
        <Status t={evalTask} />
        {evalData && <EvalPanel key={evalData.selectedIds.join('|') + evalData.candidates.length} data={evalData} parsed={analysis.evaluation} disabled={busy} onApply={applyEvaluation} />}
      </section>
      {staff.length > 0 && <section className="rfp-step">
        <h3>조직도 설정</h3>
        <p className="muted">선택한 인력으로 PM·부문·담당업무 작성안을 만든 뒤 고쳐 쓸 수 있습니다. 만들지 않으면 채울 때 자동으로 만듭니다.</p>
        <div className="rfp-row"><button className="primary" onClick={makePlan} disabled={busy}>{orgPlan ? '작성안 다시 만들기' : '조직도 작성안 만들기'}</button>
          {orgPlan && <button onClick={() => setOrgPlan(null)} disabled={busy}>설정 버리고 자동으로</button>}</div>
        <Status t={planTask} />
        {orgPlan && <OrgEditor plan={orgPlan} people={candidates.data?.staff || []} onChange={value => { setOrgPlan(value); apply.setResult(null); }} disabled={busy} />}
      </section>}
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
            <td>{table.mode === 'pairs' ? '라벨형' : '반복표'}</td><td>{table.availableRows}</td>
            <td>{table.warnings.join(' ')}{table.suggestion && <> <button type="button" onClick={() => useSuggestion(table)} disabled={busy}>이 표를 {table.suggestion.label} 표로 채우기</button></>}</td></tr>)}
        </tbody></table></div>
        {!!analysis.requirements.forms.length && <ul>{analysis.requirements.forms.map(form => <li key={form.number + form.title}>{form.title} · {form.label}</li>)}</ul>}
        {!!analysis.requirements.requirements.length && <ul>{analysis.requirements.requirements.map(req => <li key={req.text}>{req.text}</li>)}</ul>}
      </details>
      <div className="rfp-row">
        <button onClick={() => fill(true)} disabled={busy || !eligible}>채우기 검증</button>
        <button className="primary" onClick={() => fill(false, 'hwpx')} disabled={busy || !eligible}>HWPX로 내려받기</button>
        <button className="primary" onClick={() => fill(false, 'pdf')} disabled={busy || !eligible}>PDF로 내려받기</button>
        <Help label="내려받기 형식"><p>HWPX는 한컴오피스에서 이어서 고칠 수 있는 파일입니다. PDF는 채운 문서를 이 브라우저에서 쪽마다 그려 만든 제출·공유용 파일로, 글자 선택은 되지 않습니다.{display.activity && ' 내려받은 기록은 설정 › 활동 기록에서 볼 수 있습니다.'}</p></Help>
        {!eligible && <span className="muted">추천을 적용하거나 인력·실적을 하나 이상 선택하세요.</span>}
      </div>
      <Status t={apply} />
      {result && <div className={result.downloadBlocked ? 'rfp-err' : 'rfp-ok'}>
        <strong>{result.downloadBlocked ? '일부 자료가 미반영되어 다운로드를 보류했습니다.' : '산출물 재열기 검증 통과'}</strong>
        {result.saved && !result.downloadBlocked && <div>{result.saved} 파일을 내려받았습니다.{display.activity && <> <a href="/activity">활동 기록 보기</a></>}</div>}
        {result.report.sensitive && <p className="muted">연령·연락처가 들어 있어 팀 공유 작업함에는 자동 저장하지 않았습니다.</p>}
        {result.saved && !result.downloadBlocked && <div className="rfp-next">{formSaver.view}
          <button type="button" onClick={() => onContinue('plan', 'rfp', template)}>→ 세부계획안 작성으로 이어가기</button>
          <button type="button" onClick={() => onContinue('works')}>작업함 보기</button>
          <small className="muted">세부계획안에는 채운 서식이 아닌 제안요청서 원문을 넘깁니다(인력 이름을 AI에 보내지 않도록).</small></div>}
        {result.plan && <TeamPlan plan={result.plan} people={candidates.data?.staff || []} orgCells={result.report.org || 0} />}
        <div>채운 셀 {result.report.filledCells} · 채운 행 {result.report.filledRows} · 검증 셀 {result.report.verification.checkedCells} · 초과 {result.report.overflow.length} · 미반영 {result.report.unfilled.length}</div>
        {result.downloadBlocked && <p>선택 건수를 줄이거나 분석 결과에서 표 종류와 빈 행을 확인해 주세요.</p>}
        {result.report.checks?.length > 0 && <details className="rfp-checks" open><summary>확인할 것 {result.report.checks.length}건 — 칸은 비워 두었습니다</summary>
          <ul>{result.report.checks.map(check => <li key={check}>{check}</li>)}</ul></details>}
        <ul>{result.report.warnings.map(warning => <li key={warning}>{warning}</li>)}</ul>
      </div>}
    </>}
  </section>;
}

/** 서식에 넣은 작성안(PM·부문·담당업무)을 사람 이름으로 보여 준다. */
function TeamPlan({ plan, people, orgCells }) {
  const name = id => people.find(p => p.id === id)?.name || '선택 인력';
  return <details className="rfp-plan" open>
    <summary>작성안 · {plan.source === 'ai' ? 'Claude AI가 제안요청서를 읽고 작성' : '규칙 기반(직위·부서 기준)'}{orgCells ? ` · 조직도 ${orgCells}칸` : ''}</summary>
    <p>사업책임자(PM) <strong>{plan.leadId ? name(plan.leadId) : '미정'}</strong>{plan.divisions.length ? <> · 부문 {plan.divisions.map(d => `${d.name}(${name(d.leadId)})`).join(', ')}</> : null}</p>
    <ul>{Object.entries(plan.members).map(([id, m]) => <li key={id}>{name(id)} · {m.assignment || '-'} · {m.role}{m.capability ? ` · 수행능력: ${m.capability}` : ''}{m.mainWork ? ` · 실적: ${m.mainWork}` : ''}</li>)}</ul>
    {plan.notes?.map(note => <p key={note} className="muted">{note}</p>)}
    <p className="muted">주요업무 수행능력은 이번 사업 담당업무에 맞춘 문구이고(사업명 없음), 주요 수행실적은 그 사람 입사 후의 회사 실적에서 골랐으며, 근무경력은 당사 재직기간입니다. 개인 참여 여부와 이전 직장 경력은 제출 전에 확인하세요.</p>
  </details>;
}

function TextTab() {
  // 추출과 비교는 각자 상태를 가진다(한쪽 오류가 다른 카드에 뜨지 않도록). 파일을 고르면 바로 실행한다.
  const x = useTask(), c = useTask(), one = useRef(), a = useRef(), b = useRef();
  const readText = () => x.run(async s => { const f = new FormData(); if (!one.current.files[0]) throw new Error('파일을 선택하세요.'); f.set('file', one.current.files[0]); return { text: await call('text', f, s) }; });
  const compare = () => c.run(async s => { const f = new FormData(); if (!a.current.files[0] || !b.current.files[0]) throw new Error('기존본과 개정본을 모두 선택하세요.'); f.set('before', a.current.files[0]); f.set('after', b.current.files[0]); return { cmp: await call('compare', f, s) }; });
  const autoCompare = () => { if (a.current.files[0] && b.current.files[0] && !c.busy) compare(); };
  const pdf = () => c.run(async s => { download(await call('compare-pdf', c.result.cmp, s, { blob: true }), '제안요청서_개정비교.pdf'); return c.result; });
  const r = x.result, k = c.result;
  return <><section className="rfp-card"><h2>본문 추출 (HWP · HWPX · PDF)</h2><p className="muted">파일을 고르면 바로 본문을 읽습니다. HWP 5의 본문과 텍스트 PDF를 읽으며, 보호된 HWP와 스캔 PDF는 열 수 없습니다.</p><div className="rfp-row"><input ref={one} type="file" accept=".hwp,.hwpx,.pdf" aria-label="본문 추출 파일" onChange={() => one.current.files[0] && readText()} /><button onClick={readText} disabled={x.busy}>다시 추출</button></div>
    <Status t={x} />
    {r?.text && <><p>{r.text.kind.toUpperCase()} · {r.text.chars.toLocaleString()}자{r.text.truncated ? ' (앞부분만 표시)' : ''}</p><textarea readOnly value={r.text.text} /></>}</section>
    <section className="rfp-card"><h2>개정 비교</h2><p className="muted">기존본과 개정본을 모두 고르면 자동으로 비교합니다.</p><div className="rfp-row"><label>기존본 <input ref={a} type="file" accept=".hwp,.hwpx,.pdf" onChange={autoCompare} /></label><label>개정본 <input ref={b} type="file" accept=".hwp,.hwpx,.pdf" onChange={autoCompare} /></label><button className="primary" onClick={compare} disabled={c.busy}>다시 비교</button></div>
    <Status t={c} />
    {k?.cmp && <><p>변경률 <strong>{k.cmp.change}%</strong> · 추가 {k.cmp.added}줄 · 삭제 {k.cmp.removed}줄</p><div className="rfp-grid"><div><h3>추가</h3><ol>{k.cmp.newLines.map((l, i) => <li key={i}>{l}</li>)}</ol></div><div><h3>삭제</h3><ol>{k.cmp.oldLines.map((l, i) => <li key={i}>{l}</li>)}</ol></div></div><button onClick={pdf} disabled={c.busy}>비교 PDF 내려받기</button></>}</section></>;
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

const TABS = [['text', '제안요청서 읽기·개정 비교'], ['fill', '서식 채우기 (HWP 변환 포함)'], ['plan', '세부계획안 작성'], ['works', '작업함 (팀 공유)'], ['rec', '인력·실적 추천'], ['docs', '제출서류 유효기간']];
export { call, download, FileDrop, CandidateList, Help, useTask, Status, Progress, useCandidates };
export default function RfpClient({ canManage, initialTool }) {
  const [section, setTab] = useWorkspaceSection('tool', 'fill', initialTool);
  const [previous, remember] = useState(null);
  const tabs = canManage ? TABS : TABS.filter(([id]) => id !== 'docs');
  const tab = tabs.some(([id]) => id === section) ? section : 'fill';
  const candidates = useCandidates(tab === 'fill');
  // 탭을 옮겨도 작업 중인 화면이 사라지지 않게 한 번 연 탭은 숨겨 둔 채 유지한다.
  const [opened, setOpened] = useState(() => new Set([tab]));
  useEffect(() => { setOpened(set => (set.has(tab) ? set : new Set([...set, tab]))); }, [tab]);
  // 탭 사이 이어 쓰기: 만든(연) 파일을 다시 올리지 않고 다음 탭의 칸에 바로 넣는다.
  const [handoff, setHandoff] = useState(null);
  const onContinue = (tool, slot, file) => { if (file) setHandoff({ tool, slot, file, at: Date.now() }); setTab(tool); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  const panes = {
    text: () => <TextTab />,
    fill: () => <FillTab candidates={candidates} previous={previous} remember={remember} handoff={handoff} onContinue={onContinue} />,
    plan: () => <PlanTab handoff={handoff} onContinue={onContinue} />,
    works: () => <WorksTab onContinue={onContinue} />,
    rec: () => <RecTab />,
    docs: () => <DocsTab />,
  };
  return <div className="rfp ax-inner">
    <div className="rfp-tabs" role="tablist" aria-label="제안서 도구">{tabs.map(([id, label]) => <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}</button>)}</div>
    {tabs.filter(([id]) => opened.has(id) || id === tab).map(([id]) => <div key={id} hidden={id !== tab}>{panes[id]()}</div>)}</div>;
}
