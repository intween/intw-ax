'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { convertLegacyHwp } from '../../modules/rfp/browser-convert';
import { hwpxToPdf } from '../../modules/rfp/browser-pdf';
import { needsSkeleton, restoreBinaries, serverCopy, stripBinaries } from '../../modules/rfp/skeleton';
import { call, download, FileDrop, Help, Status, useTask } from './RfpClient';
import { useSaver, WorkBar } from './Works';

const KIND_LABEL = { rfp: '제안요청서', plan: '세부계획안' };
const mb = size => `${(size / 1024 / 1024).toFixed(1)}MB`;
async function postJson(url, body) {
  const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.error?.message || data?.error || `요청 실패 (${response.status})`);
  return data;
}
const fromBase64 = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0));

/**
 * 예시 문서 한 번 클릭으로 불러오기. 문서는 비공개 저장소(p2-samples)에 있고, 서명된 주소로 브라우저가 바로 받는다.
 * Owner는 여기서 예시를 등록·삭제할 수 있다.
 */
export function SampleBar({ kind, disabled, onPick }) {
  const [items, setItems] = useState(null), [canManage, setCanManage] = useState(false);
  const [busy, setBusy] = useState(''), [error, setError] = useState('');
  const picker = useRef(null);
  const load = useCallback(() => fetch(`/api/samples?kind=${kind}`, { cache: 'no-store' })
    .then(async r => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || '예시 목록을 불러오지 못했습니다.'); setItems(d.items); setCanManage(!!d.canManage); })
    .catch(e => { setItems([]); setError(e.message); }), [kind]);
  useEffect(() => { load(); }, [load]);
  async function pick(item) {
    setBusy(item.id); setError('');
    try {
      const { url, name } = await postJson('/api/samples', { op: 'url', id: item.id });
      const response = await fetch(url);
      if (!response.ok) throw new Error('예시 문서를 내려받지 못했습니다.');
      const blob = await response.blob();
      onPick(Object.assign(new File([blob], name, { type: blob.type || 'application/octet-stream' }), { origin: 'sample' }));
    } catch (e) { setError(e.message); } finally { setBusy(''); }
  }
  async function add(file) {
    if (!file) return;
    setBusy('add'); setError('');
    try {
      const slot = await postJson('/api/samples', { op: 'upload', kind, name: file.name, size: file.size });
      const put = await fetch(slot.url, { method: 'PUT', headers: { 'content-type': file.type || 'application/octet-stream', 'x-upsert': 'false' }, body: file });
      if (!put.ok) throw new Error(`예시 문서를 올리지 못했습니다 (${put.status}).`);
      await postJson('/api/samples', { op: 'commit', id: slot.id, kind, name: file.name, size: file.size });
      await load();
    } catch (e) { setError(e.message); } finally { setBusy(''); }
  }
  async function remove(item) {
    if (!window.confirm(`예시 '${item.name}'을(를) 목록과 저장소에서 지울까요? 되돌릴 수 없습니다.`)) return;
    setBusy(item.id); setError('');
    try { await postJson('/api/samples', { op: 'remove', id: item.id }); await load(); } catch (e) { setError(e.message); } finally { setBusy(''); }
  }
  if (items && !items.length && !canManage && !error) return null;
  return <div className="rfp-samples">
    <span className="muted">예시 {KIND_LABEL[kind]}</span>
    {items === null && <span className="muted">불러오는 중…</span>}
    {items?.map(item => <span key={item.id} className="rfp-chip">
      <button type="button" disabled={disabled || !!busy} onClick={() => pick(item)} title={`${item.name} · ${mb(item.size)} · 클릭하면 바로 불러옵니다`}>
        {busy === item.id ? '불러오는 중…' : item.name}
      </button>
      {canManage && <button type="button" className="rfp-chip-x" aria-label={`${item.name} 예시 삭제`} disabled={!!busy} onClick={() => remove(item)}>×</button>}
    </span>)}
    {canManage && <>
      <input ref={picker} hidden type="file" accept=".hwp,.hwpx,.pdf" aria-label={`예시 ${KIND_LABEL[kind]} 등록`} onChange={e => { add(e.target.files[0]); e.target.value = ''; }} />
      <button type="button" className="rfp-chip-add" disabled={!!busy} onClick={() => picker.current.click()}>{busy === 'add' ? '올리는 중…' : '+ 예시 등록'}</button>
      <Help label="예시 문서"><p>테스트·시연에 자주 쓰는 문서를 비공개 저장소에 올려 두면 이 화면에서 한 번 클릭으로 불러옵니다. 로그인한 구성원만 볼 수 있고, 등록·삭제는 Owner만 할 수 있습니다(50MB 이하).</p></Help>
    </>}
    {error && <span className="rfp-err" role="alert">{error}</span>}
  </div>;
}

/** HWP면 브라우저에서 HWPX로 바꾼다. */
const asHwpx = (file, progress) => (/\.hwp$/i.test(file.name) ? convertLegacyHwp(file, progress) : file);

/** 3개씩 나눠 동시에 처리한다. 각 묶음은 한 번 다시 시도하고, 그래도 실패하면 원문을 둔다. */
async function writeAll(chunks, write, onDone) {
  const results = new Array(chunks.length); let next = 0, done = 0;
  async function worker() {
    while (next < chunks.length) {
      const i = next++;
      try { results[i] = await write(chunks[i], i); } catch { try { results[i] = await write(chunks[i], i); } catch (e) { results[i] = { failed: e.message }; } }
      onDone(++done);
    }
  }
  await Promise.all([worker(), worker(), worker()]);
  return results;
}

const SECONDS_PER_CHUNK = 30;

const MODE_LABEL = { rfp: '제안요청서로 새로 쓰기', refresh: '예전 계획안 고쳐 쓰기', transfer: '제안요청서 내용 그대로 옮기기' };

export function PlanTab({ handoff, onContinue }) {
  const t = useTask(), pdf = useTask(), saver = useSaver();
  const [template, setTemplate] = useState(null), [rfp, setRfp] = useState(null), [arrived, setArrived] = useState('');
  const [mode, setMode] = useState('rfp'), [topic, setTopic] = useState(''), [direction, setDirection] = useState('');
  // 서식 채우기·작업함에서 넘겨받은 파일을 해당 칸에 넣는다(다시 올릴 필요 없음).
  useEffect(() => {
    if (handoff?.tool !== 'plan') return;
    if (handoff.slot === 'template') { setTemplate(handoff.file); setMode('refresh'); setArrived(`양식으로 ‘${handoff.file.name}’을(를) 가져왔습니다. 고쳐 쓸 방향을 적으세요.`); }
    else { setRfp(handoff.file); setArrived(`제안요청서로 ‘${handoff.file.name}’을(를) 가져왔습니다. 양식과 주제·방향을 정하세요.`); }
    t.setResult(null);
  }, [handoff]); // eslint-disable-line react-hooks/exhaustive-deps
  const pickTemplate = file => { setTemplate(file); setArrived(''); t.setResult(null); };
  const pickRfp = file => { setRfp(file); setArrived(''); };
  const needsRfp = mode !== 'refresh';
  const busy = t.busy || pdf.busy;
  const ready = template && (!needsRfp || rfp) && (mode === 'transfer' || topic.trim() || direction.trim());

  const run = () => t.run(async progress => {
    // 1) 양식: HWP → HWPX(브라우저) → 그림 뺀 뼈대(서버로 보냄). 그림은 이 브라우저에만 남는다.
    const doc = await asHwpx(template, progress);
    progress({ phase: '양식에서 그림을 떼어 두는 중', pct: null });
    const original = new Uint8Array(await doc.arrayBuffer());
    const { bytes: skeletonBytes, removed, count } = stripBinaries(original);
    const skeleton = new File([skeletonBytes], doc.name.replace(/\.hwp$/i, '.hwpx'), { type: 'application/hwp+zip' });
    if (skeleton.size > 4 * 1024 * 1024 - 200_000) throw new Error('그림을 빼도 양식 본문이 4MB를 넘습니다. 문서를 나눠 주세요.');
    // 2) 제안요청서 글 뽑기(선택).
    let rfpText = '';
    if (rfp) {
      const source = rfp.size > 4 * 1024 * 1024 - 200_000 || needsSkeleton(rfp) ? await serverCopy(await asHwpx(rfp, progress)) : rfp;
      const form = new FormData(); form.set('file', source);
      rfpText = (await call('text', form, progress, { eta: 5 })).text || '';
      if (rfpText.trim().length < 50) throw new Error('제안요청서에서 글을 거의 읽지 못했습니다. 스캔 PDF라면 HWP·HWPX로 올려 주세요.');
    }
    // 3) 문단 뽑기.
    const unitsForm = new FormData(); unitsForm.set('file', skeleton); unitsForm.set('rfpText', rfpText);
    const plan = await call('plan-units', unitsForm, progress, { eta: 3 });
    if (!plan.ai) throw new Error('Claude API 키가 설정되지 않아 세부계획안을 쓸 수 없습니다. 관리자에게 ANTHROPIC_API_KEY 설정을 요청하세요.');
    const byId = new Map(plan.units.map(u => [u.id, u]));
    const chunks = plan.chunks.map(ids => ids.map(id => byId.get(id)));
    // 4) 묶음마다 Claude가 다시 쓴다.
    const eta = Math.ceil(chunks.length / 3) * SECONDS_PER_CHUNK;
    const started = Date.now();
    const tick = done => {
      const left = done ? Math.max(0, Math.round(((Date.now() - started) / done) * (chunks.length - done) / 1000)) : eta;
      progress({ phase: `Claude가 문단 ${plan.units.length}개를 쓰는 중 · 묶음 ${done}/${chunks.length} · 남은 시간 약 ${left}초`, pct: Math.round((done / chunks.length) * 100) });
    };
    tick(0);
    const written = await writeAll(chunks, (units, i) => postJson('/api/rfp/plan-write', {
      mode, topic, direction, rfpText, outline: plan.outline, units, part: `${i + 1}/${chunks.length}`,
    }), tick);
    const replacements = written.flatMap(w => w.replacements || []);
    const failed = written.filter(w => w.failed).length;
    if (!replacements.length) throw new Error(written.find(w => w.failed)?.failed || 'AI가 바꿀 문단을 돌려주지 않았습니다.');
    // 5) 적용·검증(서버) → 그림 되돌리기(브라우저) → 내려받기.
    const applyForm = new FormData();
    applyForm.set('file', skeleton); applyForm.set('replacements', JSON.stringify(replacements)); applyForm.set('title', topic.trim());
    const out = await call('plan-apply', applyForm, progress, { eta: 5 });
    progress({ phase: '그림을 다시 넣는 중', pct: null });
    const finished = count ? restoreBinaries(fromBase64(out.dataBase64), original) : fromBase64(out.dataBase64);
    download(new Blob([finished], { type: 'application/hwp+zip' }), out.fileName);
    saver.save({ kind: 'plan', data: finished, name: out.fileName, note: [MODE_LABEL[mode], topic.trim() && `주제 ${topic.trim()}`, `양식 ${template.name}`, rfp && `제안요청서 ${rfp.name}`].filter(Boolean).join(' · ') });
    return { ...out, bytes: finished, failed, chunks: chunks.length, notes: [...new Set(written.flatMap(w => w.notes || []))].slice(0, 12) };
  });

  const savePdf = () => pdf.run(async progress => {
    const made = await hwpxToPdf(t.result.bytes, progress);
    download(new Blob([made.bytes], { type: 'application/pdf' }), t.result.fileName.replace(/\.hwpx$/i, '.pdf'));
    return made;
  });

  const r = t.result;
  return <section className="rfp-card">
    <div className="rfp-heading"><h2>세부계획안 작성</h2><Help label="세부계획안 작성">
      <p>양식이 되는 세부계획안(예전 계획안)의 표·그림·글자 모양은 그대로 두고 문단 글만 바꿉니다. 문서 본문 글과 제안요청서 글, 적은 주제·방향을 Claude에 보냅니다. 그림은 서버로 보내지 않습니다. 회사 인력 명부는 보내지 않습니다.</p>
    </Help></div>
    <p className="muted">양식으로 쓸 세부계획안과 (필요하면) 제안요청서를 고르고, 작성 방식과 주제·방향을 적으세요. 만든 결과는 팀 작업함에 자동 저장됩니다.</p>
    {arrived && <p className="rfp-handoff" role="status">{arrived}</p>}

    <section className="rfp-step">
      <h3>1. 양식이 될 세부계획안</h3>
      <WorkBar kinds="plan" disabled={busy} onPick={pickTemplate} />
      <SampleBar kind="plan" disabled={busy} onPick={pickTemplate} />
      <FileDrop formats={['hwp', 'hwpx']} label="세부계획안 양식 HWP 또는 HWPX" file={template} disabled={busy} select={pickTemplate} />
    </section>

    <section className="rfp-step">
      <h3>2. 작성 방식</h3>
      <div className="rfp-modes" role="radiogroup" aria-label="작성 방식">
        {[['rfp', '제안요청서로 새로 쓰기', '제안요청서의 과업·목표·일정과 적은 주제·방향으로 새 계획을 씁니다.'],
          ['refresh', '예전 계획안 고쳐 쓰기', '양식 계획안의 구성과 좋은 표현은 살리고 새 주제·방향에 맞게 고칩니다. 제안요청서는 있으면 참고합니다.'],
          ['transfer', '제안요청서 내용 그대로 옮기기', '제안요청서의 과업 내용·명칭·수량·일정을 이 양식에 최대한 그대로 옮깁니다.']].map(([id, label, help]) =>
          <label key={id} className={mode === id ? 'on' : ''}><input type="radio" name="plan-mode" aria-label={label} checked={mode === id} onChange={() => setMode(id)} disabled={busy} /> <strong>{label}</strong><small className="muted">{help}</small></label>)}
      </div>
    </section>

    <section className="rfp-step">
      <h3>3. 제안요청서 {needsRfp ? '(필수)' : '(선택)'}</h3>
      <WorkBar kinds="rfp" disabled={busy} onPick={pickRfp} />
      <SampleBar kind="rfp" disabled={busy} onPick={pickRfp} />
      <FileDrop formats={['hwp', 'hwpx', 'pdf']} label="제안요청서 HWP·HWPX·PDF" file={rfp} disabled={busy} select={pickRfp} />
      {rfp && <button type="button" disabled={busy} onClick={() => setRfp(null)}>제안요청서 빼기</button>}
    </section>

    <section className="rfp-step">
      <h3>4. 주제와 방향</h3>
      <label>사업명·주제 <input value={topic} maxLength={150} onChange={e => setTopic(e.target.value)} placeholder="예: 2027 모두의 창업 멘토기관 프로그램" disabled={busy} /></label>
      <label>방향 <textarea value={direction} maxLength={3000} onChange={e => setDirection(e.target.value)} disabled={busy}
        placeholder={'예: 온라인 교육 비중을 늘리고, 1:1 멘토링을 6회로, 데모데이는 12월 둘째 주. 일정·장소가 정해지지 않은 곳은 ○○로 둔다.'} /></label>
    </section>

    <div className="rfp-row">
      <button className="primary" disabled={busy || !ready} onClick={run}>세부계획안 만들기 (HWPX)</button>
      {!ready && <span className="muted">{!template ? '양식을 고르세요.' : needsRfp && !rfp ? '이 방식은 제안요청서가 필요합니다.' : '주제나 방향을 적으세요.'}</span>}
      <span className="muted">문단 수에 따라 1~3분 걸립니다.</span>
    </div>
    <Status t={t} />
    {r && <div className="rfp-ok">
      <strong>재열기 검증 통과 · 문단 {r.report.changed}개를 바꿔 내려받았습니다.</strong>
      <div className="muted">요청 {r.report.requested} · 건너뜀 {r.report.skipped}{r.failed ? ` · 실패한 묶음 ${r.failed}/${r.chunks}(그 부분은 원문 유지)` : ''}</div>
      <div className="rfp-row">
        <button onClick={() => download(new Blob([r.bytes], { type: 'application/hwp+zip' }), r.fileName)}>HWPX 다시 내려받기</button>
        <button onClick={savePdf} disabled={busy}>PDF로 내려받기</button>
      </div>
      <Status t={pdf} />
      <div className="rfp-next">{saver.view}
        <button type="button" disabled={busy} onClick={() => { pickTemplate(Object.assign(new File([r.bytes], r.fileName, { type: 'application/hwp+zip' }), { origin: 'work' })); setMode('refresh'); setArrived(`방금 만든 ‘${r.fileName}’을(를) 양식으로 넣었습니다. 고칠 방향을 적고 다시 만드세요.`); }}>→ 이 결과로 다시 고쳐 쓰기</button>
        <button type="button" onClick={() => onContinue('works')}>작업함 보기</button>
      </div>
      {!!r.notes.length && <><h4>확인할 점</h4><ul>{r.notes.map(n => <li key={n}>{n}</li>)}</ul></>}
      <details><summary>바뀐 문단 보기 ({r.report.samples.length}{r.report.changed > r.report.samples.length ? `/${r.report.changed}` : ''})</summary>
        <div className="table-wrap"><table><thead><tr><th>원래</th><th>바뀐 글</th></tr></thead><tbody>
          {r.report.samples.map(s => <tr key={s.id}><td className="muted">{s.before}</td><td>{s.after}</td></tr>)}
        </tbody></table></div>
      </details>
    </div>}
  </section>;
}
