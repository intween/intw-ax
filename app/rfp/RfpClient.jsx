'use client';
import { useRef, useState } from 'react';

const STATUS = { done: '이식·테스트 완료', partial: '일부 완료', blocked: '외부 결정 필요', out: '범위 밖' };
const SAMPLE_STAFF = '[{"id":"s1","name":"합성 인력","position":"합성 직위","careerYears":7,"careerVerified":true,"careerSource":"합성 증빙"}]';
const SAMPLE_PERF = '[{"id":"p1","taskName":"합성 행사 운영","client":"합성 발주처","amount":1000000}]';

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
const parse = (text, label) => { try { const v = JSON.parse(text || '[]'); if (!Array.isArray(v)) throw 0; return v; } catch { throw new Error(`${label}는 JSON 배열이어야 합니다.`); } };

function FillTab() {
  const t = useTask(), file = useRef(), [staff, setStaff] = useState(SAMPLE_STAFF), [perf, setPerf] = useState(SAMPLE_PERF), [mapping, setMapping] = useState('');
  const form = (extra = {}) => { const f = new FormData(); if (!file.current.files[0]) throw new Error('HWPX 파일을 선택하세요.'); f.set('file', file.current.files[0]); Object.entries(extra).forEach(([k, v]) => f.set(k, v)); return f; };
  const analyze = () => t.run(s => call('analyze', form(), s));
  const fill = preview => t.run(async s => {
    const f = form({ staff: JSON.stringify(parse(staff, '인력')), performance: JSON.stringify(parse(perf, '실적')), ...(preview ? { preview: '1' } : {}), ...(mapping.trim() ? { mappings: mapping } : {}) });
    const r = await call('fill', f, s);
    if (!preview && r.dataBase64) download(r.dataBase64, r.fileName, 'application/octet-stream');
    return { fill: r };
  });
  const r = t.result;
  return <section className="rfp-card"><h2>HWPX 서식 채우기</h2>
    <p className="muted">HWPX만 채울 수 있습니다(4MB 이하). 인력·실적은 DB 연결 전까지 합성 JSON으로 입력하며 실제 개인정보를 넣지 마세요. 업로드 파일은 저장하지 않습니다.</p>
    <div className="rfp-row"><input ref={file} type="file" accept=".hwpx" aria-label="HWPX 서식 파일" /><button onClick={analyze} disabled={t.busy}>구조 분석</button></div>
    <div className="rfp-grid"><label>선택 인력(JSON)<textarea value={staff} onChange={e => setStaff(e.target.value)} /></label><label>선택 실적(JSON)<textarea value={perf} onChange={e => setPerf(e.target.value)} /></label></div>
    <label>표 매핑(선택, JSON 배열)<textarea value={mapping} onChange={e => setMapping(e.target.value)} placeholder="비우면 자동 분류를 사용합니다" /></label>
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
  return <><section className="rfp-card"><h2>본문 추출 (HWPX · PDF)</h2><p className="muted">HWP 바이너리와 스캔 PDF는 지원하지 않습니다.</p><div className="rfp-row"><input ref={one} type="file" accept=".hwpx,.pdf" aria-label="본문 추출 파일" /><button onClick={readText} disabled={t.busy}>추출</button></div>
    {r?.text && <><p>{r.text.kind.toUpperCase()} · {r.text.chars.toLocaleString()}자{r.text.truncated ? ' (앞부분만 표시)' : ''}</p><textarea readOnly value={r.text.text} /></>}</section>
    <section className="rfp-card"><h2>개정 비교</h2><div className="rfp-row"><label>기존본 <input ref={a} type="file" accept=".hwpx,.pdf" /></label><label>개정본 <input ref={b} type="file" accept=".hwpx,.pdf" /></label><button className="primary" onClick={compare} disabled={t.busy}>비교</button></div>
    <Status t={t} />
    {r?.cmp && <><p>변경률 <strong>{r.cmp.change}%</strong> · 추가 {r.cmp.added}줄 · 삭제 {r.cmp.removed}줄</p><div className="rfp-grid"><div><h3>추가</h3><ol>{r.cmp.newLines.map(l => <li key={l}>{l}</li>)}</ol></div><div><h3>삭제</h3><ol>{r.cmp.oldLines.map(l => <li key={l}>{l}</li>)}</ol></div></div><button onClick={pdf} disabled={t.busy}>비교 PDF 내려받기</button></>}</section></>;
}

function CertTab() {
  const t = useTask(), file = useRef(), [sample, setSample] = useState('{"name":"","dept":"","title":"","period":"","sentence":"","issued":""}');
  const [p, setP] = useState({ name: '', dept: '', title: '', joinDate: '', address: '', birthDate: '', gender: '' });
  const set = k => e => setP({ ...p, [k]: e.target.value });
  const go = () => t.run(async s => { const f = new FormData(); if (!file.current.files[0]) throw new Error('양식 HWPX를 선택하세요.'); f.set('template', file.current.files[0]); f.set('sample', sample); f.set('person', JSON.stringify(p)); const r = await call('certificate', f, s); download(r.dataBase64, r.fileName, 'application/octet-stream'); return { cert: r }; });
  return <section className="rfp-card"><h2>재직증명서</h2><p className="muted">입력값은 이 요청 처리에만 쓰이고 저장·기록하지 않습니다. 주민등록번호는 생년월일·성별로 <code>YYMMDD-N******</code> 형식만 만듭니다. 양식 안의 현재 문구(치환할 원본 문자열)를 정확히 입력하세요.</p>
    <div className="rfp-row"><input ref={file} type="file" accept=".hwpx" aria-label="재직증명서 양식" /></div>
    <div className="rfp-grid">{[['name', '성명'], ['dept', '부서'], ['title', '직위'], ['joinDate', '입사일'], ['address', '주소'], ['birthDate', '생년월일'], ['gender', '성별']].map(([k, l]) => <label key={k}>{l}<input value={p[k]} onChange={set(k)} autoComplete="off" /></label>)}</div>
    <label>양식 속 원본 문자열(JSON: name, rrn, address, dept, title, period, sentence, issued, watermark)<textarea value={sample} onChange={e => setSample(e.target.value)} /></label>
    <div className="rfp-row"><button className="primary" onClick={go} disabled={t.busy}>발급·내려받기</button></div><Status t={t} />
    {t.result?.cert && <div className="rfp-ok">치환 {t.result.cert.replaced}곳 · 재열기 검증 통과{t.result.cert.warnings.map(w => <div key={w}>⚠ {w}</div>)}</div>}</section>;
}

function DocsTab() {
  const t = useTask(), [text, setText] = useState('[{"name":"합성 서류","org":"합성 기관","expiryDate":"2027-01-31","note":""}]');
  const go = () => t.run(s => call('documents', { items: parse(text, '서류') }, s));
  const L = { expired: '만료', imminent: '임박', normal: '정상', none: '기한 없음' };
  return <section className="rfp-card"><h2>입찰행정서류 유효기간</h2><p className="muted">저장된 D-day가 아니라 만료일에서 오늘 기준으로 다시 계산합니다.</p><textarea value={text} onChange={e => setText(e.target.value)} />
    <div className="rfp-row"><button className="primary" onClick={go} disabled={t.busy}>상태 계산</button></div><Status t={t} />
    {t.result && <table><thead><tr><th>서류</th><th>발급기관</th><th>만료일</th><th>D-day</th><th>상태</th></tr></thead><tbody>{t.result.items.map(i => <tr key={i.name}><td>{i.name}{i.needsCheck ? ' ⚠' : ''}</td><td>{i.org}</td><td>{i.expiryDate || '-'}</td><td>{i.dday ?? '-'}</td><td>{L[i.status]}</td></tr>)}</tbody></table>}</section>;
}

function RecTab() {
  const t = useTask(), [body, setBody] = useState('경력 5년 이상의 책임자가 참여해야 한다.'), [title, setTitle] = useState('창업기업 투자연계 사업 운영 용역');
  const [perf, setPerf] = useState('[{"id":"p1","taskName":"합성 창업 투자연계 프로그램","client":"합성원","year":2025,"field":"스타트업 지원"}]');
  const [staff, setStaff] = useState('[{"id":"s1","name":"합성A","department":"합성부","position":"합성직위","career":"8년 2개월"},{"id":"s2","name":"합성B","career":"3년"}]');
  const go = () => t.run(async s => { const body2 = { name: title, bidTitle: title, body, performances: parse(perf, '실적'), staff: parse(staff, '인력') }; const rec = await call('recommend', body2, s); const org = await call('org', { text: body, staff: body2.staff }, s); return { rec, org }; });
  const r = t.result;
  return <section className="rfp-card"><h2>실적·인력·조직도 추천</h2><p className="muted">외부 AI는 승인 전이라 꺼져 있고 규칙 기반 초안을 제공합니다. 근거 없는 자격은 추정하지 않으며 담당자가 확인해야 합니다.</p>
    <label>공고/사업명<input style={{ width: '100%' }} value={title} onChange={e => setTitle(e.target.value)} /></label><label>RFP 본문<textarea value={body} onChange={e => setBody(e.target.value)} /></label>
    <div className="rfp-grid"><label>실적(JSON)<textarea value={perf} onChange={e => setPerf(e.target.value)} /></label><label>인력(JSON)<textarea value={staff} onChange={e => setStaff(e.target.value)} /></label></div>
    <div className="rfp-row"><button className="primary" onClick={go} disabled={t.busy}>추천 받기</button></div><Status t={t} />
    {r && <><p>판정 분야: <strong>{r.rec.field.field || '없음'}</strong>{r.rec.requirement && <> · 요구 경력 {r.rec.requirement.years}년 이상</>}</p>
      <h3>유사 실적</h3><table><tbody>{r.rec.matches.map(m => <tr key={m.id ?? m.taskName}><td>{m.taskName}</td><td>{m.scorePct}점</td><td>{m.hits.join(', ')}{m.sameOrg ? ' · 같은 발주처' : ''}</td></tr>)}</tbody></table>{!r.rec.matches.length && <p className="muted">유사한 실적이 없습니다.</p>}
      <h3>참여인력(경력순)</h3><table><tbody>{r.rec.people.map(p => <tr key={p.id ?? p.name}><td>{p.name}</td><td>{p.career || '경력 미확인'}</td><td>{p.meets ? '요건 충족' : '충족 아님/확인 필요'}</td></tr>)}</tbody></table>
      <h3>조직도 초안({r.org.source === 'ai' ? 'AI' : '규칙 기반'})</h3><ul>{r.org.roles.map(x => <li key={x.name}><strong>{x.role}</strong> {x.name}{x.reportsTo ? ` → ${x.reportsTo}` : ''} <small className="muted">{x.reason}</small></li>)}{r.org.notes.map(n => <li key={n}>{n}</li>)}</ul></>}</section>;
}

function InventoryTab({ inventory }) {
  return <section className="rfp-card"><h2>기능 인벤토리 (Apps Script → Next.js)</h2><table><thead><tr><th>기능</th><th>원본</th><th>상태</th><th>비고</th></tr></thead><tbody>{inventory.map(i => <tr key={i.id}><td>{i.name}</td><td>{i.source}</td><td><span className={`rfp-tag ${i.status}`}>{STATUS[i.status]}</span></td><td>{i.note}</td></tr>)}</tbody></table></section>;
}

const TABS = [['fill', 'HWPX 채우기'], ['text', '본문·개정 비교'], ['cert', '재직증명서'], ['docs', '서류 유효기간'], ['rec', '추천'], ['inv', '인벤토리']];
export default function RfpClient({ inventory }) {
  const [tab, setTab] = useState('fill');
  return <main className="rfp"><h1>제안요청서 도구</h1><p className="muted">문서·증명서·RFP 기능. 인증 연결 전에는 서버가 모든 요청을 차단합니다(503).</p>
    <div className="rfp-tabs" role="tablist">{TABS.map(([id, label]) => <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}</button>)}</div>
    {tab === 'fill' && <FillTab />}{tab === 'text' && <TextTab />}{tab === 'cert' && <CertTab />}{tab === 'docs' && <DocsTab />}{tab === 'rec' && <RecTab />}{tab === 'inv' && <InventoryTab inventory={inventory} />}</main>;
}
