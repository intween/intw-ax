'use client';
/**
 * 서식 채우기 (제안요청서 서식 자동 작성). 「인트윈 입찰 관리」의 [제안요청서 제작] 흐름(runJob)을 그대로 옮겼다.
 * ① 읽기 → ② 규칙 채우기(회사정보·재무·작성일자) → ③ 투입팀(직접 선택·규칙·AI) → ④ 기준 데이터(인력·이력·실적·연혁·조직도·서명 줄)
 * → ⑤ AI(남은 빈칸만, Claude Opus 5.5) → ⑥ 저장. ④는 반드시 ⑤보다 먼저.
 * 한글 파일은 브라우저에서만 고친다(서버로 보내지 않음). 서버는 기준 데이터와 Claude 호출만 맡는다.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { FILL } from '../../modules/rfp/fill-engine';
import { convertLegacyHwp } from '../../modules/rfp/browser-convert';
import { download, FileDrop, Help } from './RfpClient';
import { SampleBar } from './PlanTab';
import { useSaver, WorkBar } from './Works';

const today = () => { const d = new Date(Date.now() + 9 * 3600e3); return d.toISOString().slice(0, 10); };
const STEPS = [['read', '문서 읽기'], ['rule', '회사정보 · 재무 · 작성일자'], ['team', '투입팀 구성'], ['perf', '유사실적 고르기 (제안요청서 기준)'], ['data', '기준 데이터 (인력 · 이력 · 실적 · 연혁 · 조직도)'], ['ai', 'AI 채우기 (남은 빈칸)'], ['save', '한글파일 저장']];
const ICON = { run: '⏳', done: '✓', err: '⚠', skip: '–' };

async function api(action, body) {
  const init = body === undefined ? { cache: 'no-store' } : body instanceof FormData ? { method: 'POST', body } : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
  const res = await fetch(`/api/rfp/${action}`, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message || `요청 실패 (${res.status})`);
  return data;
}
const coMap = rows => Object.fromEntries((rows || []).map(r => [String(r['항목'] || '').trim(), String(r['값'] || '').trim()]));
const titleOf = name => String(name || '').replace(/\.(hwpx?|pdf)$/i, '').replace(/^\s*붙임\s*\d*\s*[.)]?\s*/, '').replace(/[\[【(（]\s*(재|제안\s*요청서)\s*[\]】)）]/g, ' ').replace(/\s*\(\d+\)$/, '').replace(/([_\s-]*(변환|최종|수정|작성|인트윈작성|v\d+))+$/i, '').replace(/^\d{6,}-/, '').replace(/제안\s*요청서[=_\s]*/g, '').replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim();

/** 표 안 글자까지 포함한 문서 전체 줄(평가기준표는 대개 표 안에 있다). */
function allLines(st) {
  const out = [];
  for (const sec of st.secs) for (const p of sec.root.getElementsByTagNameNS('*', 'p')) {
    const t = [...p.getElementsByTagNameNS('*', 't')].filter(t => { let n = t.parentNode; while (n && n.localName !== 'p') n = n.parentNode; return n === p; }).map(t => t.textContent).join('').trim();
    if (t) out.push(t);
  }
  return out;
}
/** 유사실적 판단용 문맥: 실적·유사·평가 관련 줄 앞뒤 + 과업 개요 앞부분. */
function perfContext(st, ctxText, bodyHead) {
  const lines = allLines(st), keep = new Set();
  lines.forEach((l, i) => { if (/실적|유사|동일|동종|평가|배점|최근\s*\d+\s*년|억\s*원|용역\s*범위/.test(l)) for (let k = i - 2; k <= i + 3; k++) if (k >= 0 && k < lines.length) keep.add(k); });
  let picked = '', last = -2;
  [...keep].sort((a, b) => a - b).forEach(i => { if (picked.length < 9000) { picked += (i !== last + 1 ? '\n…\n' : '\n') + lines[i].slice(0, 300); last = i; } });
  return (ctxText ? '[과업지시서 앞부분]\n' + ctxText.slice(0, 3000) + '\n\n' : '') + '[제안요청서 앞부분]\n' + bodyHead.slice(0, 3500) + '\n\n[제안요청서 중 실적·평가 관련 부분]' + picked;
}
/** 여러 개를 동시에 최대 n개씩 */
async function pool(items, n, fn) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); } }));
  return out;
}

function BasePanel({ base, reload, canManage }) {
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState(null);
  const picker = useRef(null);
  if (!base) return <section className="rfp-card"><p className="muted">기준 데이터를 불러오는 중…</p></section>;
  if (base.error) return <section className="rfp-card"><p className="rfp-err">{base.error}</p></section>;
  async function upload(file) {
    if (!file) return;
    setBusy(true); setMsg(null);
    try {
      const form = new FormData(); form.set('file', file);
      const r = await api('fill-import', form);
      setMsg({ ok: true, text: `가져왔어요: ${r.saved.map(s => `${s.kind} ${s.count}행`).join(', ')}${r.skipped.length ? ` · 건너뜀: ${r.skipped.join(', ')}` : ''}` });
      reload();
    } catch (e) { setMsg({ ok: false, text: e.message }); } finally { setBusy(false); }
  }
  const row = (label, n, extra) => <tr><td>{label}</td><td>{n}</td><td className="muted">{extra}</td></tr>;
  const info = base.info || {};
  const src = k => (base.derived || []).includes(k) ? '명부·실적에서 대신 만듦' : info[k]?.updatedAt ? `${info[k].source || '엑셀'} · ${String(info[k].updatedAt).slice(0, 10)}` : '';
  return <section className="rfp-card">
    <h2>기준 데이터</h2>
    <details><summary>현재 쓰는 기준 데이터 보기 (회사정보 {base.co.length} · 재무 {base.fin.length}년 · 투입인력 {base.staff.length}명 · 인력이력 {base.hist.length} · 회사연혁 {base.chist.length} · 명부 {base.roster.length}명 · 실적 {base.perf.length}건)</summary>
      <table className="rfp-table"><tbody>
        {row('회사정보', base.co.length, src('회사정보'))}{row('재무현황', base.fin.length, src('재무현황'))}{row('투입인력', base.staff.length, src('투입인력'))}
        {row('인력이력', base.hist.length, src('인력이력'))}{row('회사연혁', base.chist.length, src('회사연혁'))}
        {row('통합명부 (인력 명부)', base.roster.length, '포털 인력 명부 · 재직자')}{row('실적증빙리스트', base.perf.length, '포털 실적')}
      </tbody></table>
    </details>
    {(base.warn || []).map(w => <p key={w} className="muted">⚠ {w}</p>)}
    {canManage && <p>
      <input ref={picker} hidden type="file" accept=".xlsx" onChange={e => { upload(e.target.files[0]); e.target.value = ''; }} />
      <button type="button" disabled={busy} onClick={() => picker.current.click()}>{busy ? '가져오는 중…' : '★과업 DB 엑셀 올리기 (회사정보·재무현황·투입인력·인력이력·회사연혁 탭)'}</button>
      <Help label="엑셀 형식">구글 시트 「★과업 DB」에서 [파일 → 다운로드 → Microsoft Excel]로 받은 파일을 그대로 올리세요. 탭 이름과 머리글이 같아야 하고, 올린 탭만 바뀝니다. 주민등록번호 형태의 값은 저장하지 않습니다.</Help>
    </p>}
    {msg && <p className={msg.ok ? 'rfp-ok' : 'rfp-err'} role="status">{msg.text}</p>}
    <p className="muted">AI 채우기: {base.ai?.enabled ? `켜짐 (${base.ai.model}) · 직원 이름은 번호로 바꿔 보내고 생년월일·나이·연락처는 보내지 않습니다.` : '꺼짐 — 서버에 Claude API 키가 없어 규칙·기준 데이터로만 채웁니다.'}</p>
  </section>;
}

export function FillAuto({ canManage, handoff, onContinue }) {
  const [base, setBase] = useState(null);
  const load = () => api('fill-base').then(setBase, e => setBase({ error: e.message }));
  useEffect(() => { load(); }, []);
  const [file, setFile] = useState(null), [refs, setRefs] = useState([]), [arrived, setArrived] = useState('');
  const [task, setTask] = useState(''), [org, setOrg] = useState(''), [no, setNo] = useState(''), [date, setDate] = useState(today());
  const [pm, setPm] = useState(''), [size, setSize] = useState(5), [picks, setPicks] = useState([]), [useAi, setUseAi] = useState(true);
  const [steps, setSteps] = useState({}), [job, setJob] = useState(null), [running, setRunning] = useState(false), [error, setError] = useState('');
  const saver = useSaver(), refPicker = useRef(null);

  const choose = (f) => { setFile(f); setJob(null); setSteps({}); setError(''); setTask(t => (!t || t === titleOf(file?.name)) ? titleOf(f.name) : t); };   // 앞 파일에서 자동으로 넣은 과업명은 새 파일 이름으로 바꿈 (직접 고친 과업명은 유지)
  useEffect(() => { if (handoff?.tool === 'fill' && handoff.file) { choose(handoff.file); setArrived(handoff.file.name); } }, [handoff]); // eslint-disable-line react-hooks/exhaustive-deps

  const staff = useMemo(() => (base?.staff || []).filter(s => String(s['재직'] || 'Y').toUpperCase() !== 'N'), [base]);
  const pmCands = staff.filter(s => s['PM후보'] === 'Y').map(s => s['성명']);
  const aiOn = Boolean(base?.ai?.enabled && useAi);
  const step = (k, s, m = '') => setSteps(x => ({ ...x, [k]: { s, m } }));

  async function run() {
    if (!file || !base || base.error) return;
    setRunning(true); setError(''); setJob(null); setSteps({});
    const J = { rule: [], data: [], ai: [], missing: [], notes: [], team: null, usage: null, perf: null };
    const meta = { 과업명: task.trim(), 발주기관: org.trim(), 공고번호: no.trim(), 작성일자: date };
    let cur = 'read';
    try {
      step('read', 'run', file.name);
      const doc = /\.hwp$/i.test(file.name) ? await convertLegacyHwp(file, p => step('read', 'run', p?.phase || 'HWP → HWPX 변환 중')) : file;
      const st = await FILL.open(doc);
      let ctxText = '';
      for (const f of refs) {
        try { const form = new FormData(); form.set('file', f); const r = await api('text', form); ctxText += `\n[${f.name}]\n${r.text}`; }
        catch (e) { J.notes.push(`과업지시서 ${f.name}을(를) 읽지 못했어요 (${e.message})`); }
      }
      step('read', 'done', `제안요청서${refs.length ? ` · 과업지시서 ${refs.length}개` : ''} 읽음${doc !== file ? ' (HWP를 HWPX로 바꿈)' : ''}`);

      cur = 'rule'; step('rule', 'run');
      const co = coMap(base.co);
      const r = FILL.ruleFill(st, { co, fin: base.fin, task: { 과업명: meta.과업명, 발주기관: meta.발주기관, 공고번호: meta.공고번호 }, date });
      J.rule = r.report; J.missing = r.missing;
      step('rule', 'done', `${r.report.length}칸 채움`);

      cur = 'team';
      const title = meta.과업명 || titleOf(doc.name);
      const text = (ctxText ? ctxText.slice(0, 30000) + '\n' : '') + FILL.bodyText(st, 30000);
      const context = (ctxText ? '[과업지시서]\n' + ctxText.slice(0, 11000) + '\n\n' : '') + '[제안요청서 본문]\n' + FILL.bodyText(st, ctxText ? 5000 : 12000);
      let weights = null;
      const rule = (why) => {
        const pk = FILL.pickTeam({ staff, hist: base.hist, title, text, pm, size, picks, date });
        if (pk.error) throw new Error(pk.error);
        J.team = pk.team; weights = pk.weights; J.notes.push(...(why ? [why] : []), ...(pk.notes || []));
        step('team', 'done', `PM ${pk.team.pm.name} · 참여 ${pk.team.members.map(x => x.name).join(', ')}${picks.length ? ' (직접 선택)' : ' (기준 데이터로 선정)'}`);
      };
      if (!aiOn || picks.length) { step('team', 'run', '전문분야 · 사업 이력과 과업 내용 비교 중'); rule(''); }
      else {
        step('team', 'run', pm ? `PM ${pm} · 참여인력 고르는 중 (AI)` : `PM 후보 ${pmCands.join(' · ') || '전체'} 중에서 고르는 중 (AI)`);
        try {
          const pl = await api('fill-plan', { meta, context, pm, size });
          J.team = pl.team; J.notes.push(...(pl.notes || [])); J.usage = pl.usage;
          step('team', 'done', `PM ${pl.team.pm.name} · 참여 ${pl.team.members.map(x => x.name).join(', ')} (AI 추천)`);
        } catch (e) { rule(`AI 팀 구성이 실패해 기준 데이터로 골랐어요 (${e.message})`); }
      }

      cur = 'perf';
      let perfPick = null;
      if (!base.perf.length) step('perf', 'skip', '실적 없음');
      else if (!aiOn) { step('perf', 'skip', 'AI를 꺼서 키워드 기준으로 고름 — 결과를 꼭 확인하세요'); J.notes.push('유사실적 판단(AI)을 끄고 작성해 실적은 키워드 기준으로 골랐어요. 제안요청서의 유사용역 기준에 맞는지 확인해 주세요.'); }
      else {
        step('perf', 'run', `실적 ${base.perf.length}건 중 제안요청서의 유사용역 기준에 맞는 것 고르는 중 (AI)`);
        try {
          const pp = await api('fill-perf', { meta, context: perfContext(st, ctxText, FILL.bodyText(st, 4000)) });
          perfPick = pp.picks.map(p => p.id); J.perf = pp;
          J.notes.push(...(pp.notes || []));
          if (pp.usage) { J.usage = J.usage || { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }; for (const k of Object.keys(J.usage)) J.usage[k] += pp.usage[k] || 0; }
          step('perf', 'done', `${pp.picks.length}건 선택 · 기준: ${pp.criteria || '-'}`);
          if (!perfPick.length) { perfPick = ['__none__']; J.notes.push('제안요청서 기준에 맞는 유사실적을 찾지 못해 수행실적 표를 비웠어요. 실적 목록을 확인해 직접 넣어 주세요.'); }
        } catch (e) { step('perf', 'err', `${e.message} — 키워드 기준으로 고름`); J.notes.push(`유사실적 판단이 실패해 실적은 키워드 기준으로 골랐어요 (${e.message}). 꼭 확인해 주세요.`); }
      }

      cur = 'data'; step('data', 'run', '참여인력 · 이력 · 실적 · 연혁 · 조직도 채우는 중');
      const n = J.team ? 1 + (J.team.members || []).length : 0, cl = FILL.cloneForms(st, n);
      if (cl.added) J.data.push({ ctx: '참여인력 이력 서식', field: '서식 복사', value: `${cl.added}장 추가 (총 ${n}명분)`, how: '기준 데이터 · 투입팀 인원만큼' });
      const data = { team: J.team, staff, hist: base.hist, chist: base.chist, perf: base.perf, roster: base.roster, co, date, title, text, weights, perfPick };
      const df = FILL.dataFill(st, data), tf = FILL.textFill(st, data);
      J.data.push(...df.report, ...tf.report); J.notes.push(...df.notes);
      if (!base.perf.length) J.notes.push('실적이 없어 실적 표는 채우지 못했어요.');
      step('data', 'done', `${df.report.length + tf.report.length}칸 채움${cl.added ? ` · 이력 서식 ${cl.added}장 복사` : ''}`);

      cur = 'ai';
      const left = FILL.slots(st), blanks = left.reduce((s, x) => s + x.blanks, 0);
      if (!aiOn) {
        step('ai', 'skip', blanks ? `남은 빈칸 ${blanks}개 (사업비 · 서술형 등)${base.ai?.enabled ? ' — AI 채우기를 끔' : ' — AI 키가 없어 건너뜀'}` : '남은 빈칸 없음');
        if (blanks) J.notes.push(`아직 빈칸이 ${blanks}개 남아 있어요 — 사업비 산출내역 · 평점 · 서술형처럼 기준 데이터에 없는 값이에요. 한글에서 직접 써 주세요.`);
      } else if (!left.length) step('ai', 'skip', '남은 빈칸이 없어요');
      else {
        const chunks = FILL.chunk(left, 6000, 12);
        let done = 0;
        const say = () => step('ai', 'run', `남은 표 ${left.length}개 · 빈칸 ${blanks}개 · ${chunks.length}묶음 중 ${done}묶음 완료 (묶음당 30초~2분)`);
        say();
        const ask = async (chunk, i) => {
          try { const res = await api('fill-ai', { meta, context, chunk, team: J.team }); return res; }
          catch (e) { return { error: `묶음 ${i + 1}: ${e.message}` }; }
          finally { done++; say(); }
        };
        // 첫 묶음으로 회사 데이터를 캐시에 올린 뒤 나머지는 동시에
        const first = await ask(chunks[0], 0);
        const rest = await pool(chunks.slice(1), 4, (c, i) => ask(c, i + 1));
        const all = [first, ...rest], fills = [], adds = [], errors = [];
        const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, ...(J.usage || {}) };
        for (const x of all) {
          if (x.error) { errors.push(x.error); continue; }
          fills.push(...x.fills); adds.push(...x.adds); x.notes.forEach(t => J.notes.includes(t) || J.notes.push(t));
          for (const k of Object.keys(usage)) usage[k] += x.usage?.[k] || 0;
        }
        J.usage = usage;
        const a = FILL.applyFills(st, fills, adds);
        J.ai = a.report; J.notes.push(...errors.map(e => '⚠ ' + e));
        step('ai', errors.length && !a.report.length ? 'err' : 'done', `${a.report.length}칸 채움${errors.length ? ` · 실패한 묶음 ${errors.length}개` : ''}`);
      }

      cur = 'save'; step('save', 'run');
      const bytes = await FILL.save(st);
      const outName = doc.name.replace(/(_변환)?\.hwpx?$/i, '') + '_인트윈작성.hwpx';
      const blob = new Blob([bytes], { type: 'application/hwp+zip' });
      step('save', 'done', outName);
      const cells = J.rule.length + J.data.length + J.ai.length;
      setJob({ ...J, blob, outName, cells });
      download(blob, outName);
      api('fill-log', { fileName: outName, cells, team: n, ai: aiOn }).catch(() => {});
      saver.save({ kind: 'form', data: blob, name: outName, note: `제안요청서 ${file.name} · ${cells}칸 · 투입 ${n}명${aiOn ? ' · AI' : ''}` });
    } catch (e) {
      setError(e.message); step(cur, 'err', e.message);
    } finally { setRunning(false); }
  }

  const togglePick = name => setPicks(p => (p.includes(name) ? p.filter(x => x !== name) : [...p, name]));
  const Report = ({ title, list }) => list.length ? <details><summary>{title} · {list.length}칸</summary>
    <table className="rfp-table"><thead><tr><th>서식</th><th>칸</th><th>넣은 값</th><th>근거</th></tr></thead>
      <tbody>{list.map((x, i) => <tr key={i}><td>{x.ctx}</td><td>{x.field}</td><td style={{ whiteSpace: 'pre-wrap' }}>{String(x.value ?? '').slice(0, 300)}</td><td className="muted">{x.how}</td></tr>)}</tbody></table></details> : null;

  return <>
    <BasePanel base={base} reload={load} canManage={canManage} />
    <section className="rfp-card">
      <h2>제안요청서 서식 자동 작성</h2>
      <p className="muted">제안요청서의 별지 서식(입찰참가신청서 · 위임장 · 서약서 · 일반현황 · 경영상태 · 조직도 · 참여인력 · 이력 · 수행실적 · 신인도 등) 빈칸을 기준 데이터로 채운 한글파일을 만듭니다. 기준 데이터로 먼저 채우고, AI는 남은 빈칸만 채웁니다. 원래 글자가 있던 칸은 바꾸지 않습니다.</p>
      {arrived && <p className="rfp-handoff" role="status">‘{arrived}’을(를) 가져왔습니다.</p>}
      <WorkBar kinds="rfp" disabled={running} onPick={choose} />
      <SampleBar kind="rfp" disabled={running} onPick={choose} />
      <FileDrop formats={['hwpx', 'hwp']} label="제안요청서" file={file} disabled={running} select={choose} />
      <p>
        <input ref={refPicker} hidden type="file" multiple accept=".pdf,.hwp,.hwpx" onChange={e => { setRefs(r => [...r, ...Array.from(e.target.files)].slice(0, 6)); e.target.value = ''; }} />
        <button type="button" disabled={running} onClick={() => refPicker.current.click()}>＋ 과업지시서 · 공고문 추가 (선택, PDF·HWP·HWPX)</button>
        {refs.map((f, i) => <span key={i} className="rfp-chip">{f.name} <button type="button" disabled={running} onClick={() => setRefs(r => r.filter((_, k) => k !== i))} aria-label="빼기">×</button></span>)}
      </p>
      <div className="rfp-grid">
        <label>과업명<input value={task} onChange={e => setTask(e.target.value)} disabled={running} placeholder="사업명 · 과업명 칸에 들어갑니다" /></label>
        <label>발주기관<input value={org} onChange={e => setOrg(e.target.value)} disabled={running} /></label>
        <label>공고번호<input value={no} onChange={e => setNo(e.target.value)} disabled={running} /></label>
        <label>작성일자<input type="date" value={date} onChange={e => setDate(e.target.value)} disabled={running} /></label>
        <label>사업총괄(PM)<select value={pm} onChange={e => setPm(e.target.value)} disabled={running}>
          <option value="">자동 (PM 후보 중)</option>
          {pmCands.length > 0 && <optgroup label="PM 후보">{pmCands.map(n => <option key={n}>{n}</option>)}</optgroup>}
          <optgroup label="전체">{staff.filter(s => s['PM후보'] !== 'Y').map(s => <option key={s['성명']}>{s['성명']}</option>)}</optgroup>
        </select></label>
        <label>참여인력 수 (PM 제외)<select value={size} onChange={e => setSize(+e.target.value)} disabled={running || picks.length > 0}>{[5, 6, 7, 8].map(n => <option key={n} value={n}>{n}명</option>)}</select></label>
      </div>
      <details><summary>참여인력 직접 고르기 (선택 · {picks.length}명) — 고르면 AI 대신 고른 사람만 씁니다</summary>
        <div className="rfp-picks">{staff.map(s => <label key={s['성명']} className="rfp-chip"><input type="checkbox" checked={picks.includes(s['성명'])} onChange={() => togglePick(s['성명'])} disabled={running} /> {s['성명']} <small className="muted">{s['직위']}{s['전문분야'] ? ` · ${s['전문분야']}` : ''}</small></label>)}</div>
      </details>
      <label className="rfp-inline"><input type="checkbox" checked={aiOn} disabled={running || !base?.ai?.enabled} onChange={e => setUseAi(e.target.checked)} /> AI로 투입팀 구성 · 남은 빈칸 채우기 (Claude Opus 5.5)</label>
      <p><button type="button" className="primary" onClick={run} disabled={!file || running || !base || base.error}>{running ? '작성 중…' : '서식 자동 작성'}</button></p>
      {Object.keys(steps).length > 0 && <ol className="rfp-steps">{STEPS.filter(([k]) => steps[k]).map(([k, label]) => <li key={k} className={`rfp-step-${steps[k].s}`}>{ICON[steps[k].s]} <b>{label}</b> <span className="muted">{steps[k].m}</span></li>)}</ol>}
      {error && <p className="rfp-err" role="alert">{error}</p>}
    </section>
    {job && <section className="rfp-card">
      <h2>결과</h2>
      <p className="rfp-ok">✓ {job.outName} · {job.cells}칸 채움 (회사정보 {job.rule.length} · 기준 데이터 {job.data.length} · AI {job.ai.length})</p>
      <p><button type="button" className="primary" onClick={() => download(job.blob, job.outName)}>한글파일 다시 내려받기</button> {saver.view}
        {onContinue && <button type="button" onClick={() => onContinue('plan', 'rfp', file)}>→ 이 제안요청서로 세부계획안 작성</button>}</p>
      <p className="muted">내려받은 파일은 한글에서 꼭 열어 보세요. 칸 넘침 · 쪽 나눔 · 날인 · 서명은 직접 확인해야 해요. 원래 글자가 있던 칸은 바꾸지 않았어요.</p>
      {job.team?.pm && <><h3>투입팀</h3><table className="rfp-table"><thead><tr><th>이름</th><th>역할</th><th>담당업무</th><th>참여율</th><th>고른 이유</th></tr></thead><tbody>
        {[{ ...job.team.pm, pm: true }, ...(job.team.members || [])].map((x, i) => <tr key={i}><td>{x.name}{x.pm ? ' (PM)' : ''}</td><td>{x.role}</td><td>{x.duty}</td><td>{x.rate}</td><td className="muted">{x.reason}</td></tr>)}
      </tbody></table></>}
      {job.perf && <><h3>유사실적 (제안요청서 기준)</h3><p className="muted">기준: {job.perf.criteria || '-'}</p>
        <table className="rfp-table"><thead><tr><th>과업명</th><th>유사한 이유</th></tr></thead><tbody>{job.perf.picks.map(p => <tr key={p.id}><td>{p.title}</td><td className="muted">{p.reason}</td></tr>)}</tbody></table>
        <p className="muted">서식의 조건(최근 N년·금액·완료)에 맞지 않는 것은 표에서 빠질 수 있어요.</p></>}
      {job.notes.length > 0 && <><h3>확인할 사항</h3><ul>{[...new Set(job.notes)].filter(Boolean).map((t, i) => <li key={i}>{t}</li>)}</ul></>}
      {job.missing.length > 0 && <><h3>값이 없어 비워 둔 칸</h3><ul>{job.missing.map((m, i) => <li key={i}>{m.ctx ? `${m.ctx} · ` : ''}{m.field || m.label || ''} — {m.why || m.reason || ''}</li>)}</ul></>}
      <Report title="회사정보 · 재무 · 작성일자 (규칙)" list={job.rule} />
      <Report title="기준 데이터 (인력 · 이력 · 실적 · 연혁)" list={job.data} />
      <Report title="AI" list={job.ai} />
      {job.usage && <p className="muted">AI 사용량: 입력 {job.usage.input} · 출력 {job.usage.output} · 캐시 읽기 {job.usage.cacheRead} · 캐시 쓰기 {job.usage.cacheWrite} 토큰</p>}
    </section>}
  </>;
}
