'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useWorkspaceSection } from '../../components/WorkspaceShell';
import { DropZone, Feedback, Help, Pager, SetupNotice, dday, fmtDate, fmtWon, useWork, workApi } from '../../components/work';
import { CandidateList, Status, call, download, useCandidates, useTask } from '../rfp/RfpClient';
import { convertLegacyHwp } from '../../modules/rfp/browser-convert';
import { suggestedSelection } from '../../modules/rfp/form-suggestions';

const STATUS = { open: ['진행 중', 'ok'], urgent: ['마감 임박', 'warn'], closed: ['마감', ''], unknown: ['마감일 미정', ''] };
const FORM_HELP = { staff: '인력 정보로 자동 채움', performance: '실적 정보로 자동 채움', holding: '회사가 보유한 증빙 첨부', writing: '담당자가 직접 작성', unknown: '내용 확인 필요' };
const packKey = 'ax-proposal-draft';

function List({ manage, open }) {
  const w = useWork();
  const [data, setData] = useState(null), [page, setPage] = useState(0);
  const [f, setF] = useState({ q: '', kind: '', status: '', sort: '' });
  const [showSettings, setShowSettings] = useState(false), [settings, setSettings] = useState(null), [manual, setManual] = useState(null);
  const load = useCallback((p = 0, filters = f) => w.run('공고 불러오는 중', async () => {
    const d = await workApi('bids', { query: { ...filters, page: p } });
    setData(d); setPage(p); setSettings((s) => s ?? { keywords: d.settings.keywords, excludes: d.settings.excludes });
  }), [w.run]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(0, f); }, [f.kind, f.status, f.sort]); // eslint-disable-line react-hooks/exhaustive-deps
  const collect = () => w.run('나라장터에서 공고 수집 중 (최대 1분)', async () => {
    const r = await workApi('bids', { body: { action: 'collect', days: 7 } });
    await load(0, f);
    if (r.errors.length && !r.fetched) w.setMessage({ error: true, text: `수집하지 못했습니다. ${[...new Set(r.errors.map((e) => e.replace(/^(용역|물품|공사): /, '')))].join(' / ')}` });
    else w.setMessage({ text: `조회 ${r.fetched}건 · 키워드 일치 ${r.matched}건 저장${r.errors.length ? ` · 일부 실패: ${r.errors.join(' / ')}` : ''}` });
  });
  const saveSettings = () => w.run('저장 중', async () => { await workApi('bids', { body: { action: 'settings', ...settings } }); }, '키워드를 저장했습니다. 다음 수집부터 적용됩니다.');
  const addManual = (e) => { e.preventDefault(); w.run('저장 중', async () => { await workApi('bids', { body: { action: 'add', ...manual } }); setManual(null); await load(0, f); }, '공고를 추가했습니다.'); };
  return <section className="portal-card">
    <div className="portal-heading"><h2>공고 목록 <Help label="입찰공고">행사·홍보·창업 지원 등 설정한 키워드가 공고명에 들어간 나라장터 공고만 모읍니다. 실제 투찰은 공동인증서가 필요해 나라장터에서 진행합니다.</Help></h2>
      {manage && <div className="portal-actions"><button onClick={() => setManual({ no: '', name: '', org: '', closes_at: '', url: '' })}>공고 직접 추가</button>
        <button onClick={() => setShowSettings(!showSettings)}>수집 키워드</button><button className="primary" disabled={Boolean(w.busy) || data?.configured === false} onClick={collect}>지금 수집</button></div>}</div>
    {data && !data.configured && <SetupNotice title="나라장터 공고 수집">공공데이터포털(data.go.kr)의 ‘조달청 나라장터 입찰공고정보서비스’ 활용 신청 후 받은 인증키를 서버 환경변수 <code>G2B_SERVICE_KEY</code>에 설정하면 ‘지금 수집’이 켜집니다. 그 전에는 ‘공고 직접 추가’로 공고번호를 입력해 같은 흐름을 쓸 수 있습니다.</SetupNotice>}
    {data?.settings.lastCollectedAt && <p className="muted">마지막 수집 {fmtDate(data.settings.lastCollectedAt)}{data.settings.lastResult ? ` · 저장 ${data.settings.lastResult.saved}건` : ''}</p>}
    <Feedback {...w} />
    {showSettings && settings && <div className="portal-edit"><label>포함 키워드 (쉼표로 구분)<textarea rows={3} style={{ width: '100%' }} value={settings.keywords} onChange={(e) => setSettings({ ...settings, keywords: e.target.value })} /></label>
      <label>제외 키워드<textarea rows={2} style={{ width: '100%' }} value={settings.excludes} onChange={(e) => setSettings({ ...settings, excludes: e.target.value })} /></label>
      <button className="primary" onClick={saveSettings}>저장</button></div>}
    {manual && <form className="portal-edit ax-form-grid" onSubmit={addManual}>
      <label>공고번호<input required value={manual.no} onChange={(e) => setManual({ ...manual, no: e.target.value })} /></label>
      <label>공고명<input required value={manual.name} onChange={(e) => setManual({ ...manual, name: e.target.value })} /></label>
      <label>수요기관<input value={manual.org} onChange={(e) => setManual({ ...manual, org: e.target.value })} /></label>
      <label>마감일시<input type="datetime-local" value={manual.closes_at} onChange={(e) => setManual({ ...manual, closes_at: e.target.value })} /></label>
      <label className="wide">나라장터 링크<input type="url" placeholder="https://" value={manual.url} onChange={(e) => setManual({ ...manual, url: e.target.value })} /></label>
      <div className="portal-actions wide"><button className="primary">추가</button><button type="button" onClick={() => setManual(null)}>취소</button></div></form>}
    {data && <div className="ax-stats"><div className="ax-stat"><small>전체 공고</small><strong>{data.stats.total}</strong></div>
      <div className="ax-stat"><small>진행 중</small><strong>{data.stats.open}</strong></div>
      <div className={`ax-stat${data.stats.urgent ? ' warn' : ''}`}><small>3일 내 마감</small><strong>{data.stats.urgent}</strong></div></div>}
    <form className="ax-filters" onSubmit={(e) => { e.preventDefault(); load(0, f); }}>
      <label>공고명 검색<input type="search" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} /></label>
      <label>업무구분<select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="">전체</option><option>용역</option><option>물품</option><option>공사</option></select></label>
      <label>상태<select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="">전체</option><option value="open">진행 중</option><option value="urgent">마감 임박</option><option value="closed">마감</option></select></label>
      <label>정렬<select value={f.sort} onChange={(e) => setF({ ...f, sort: e.target.value })}><option value="">마감 임박순</option><option value="notice">최근 공고순</option><option value="budget">예산 큰 순</option></select></label>
      <button>검색</button><button type="button" onClick={() => { const z = { q: '', kind: '', status: '', sort: '' }; setF(z); load(0, z); }}>초기화</button></form>
    {data && (data.rows.length ? <><div className="table-wrap"><table><thead><tr><th>공고명</th><th>수요기관</th><th>구분</th><th>마감</th><th>예산</th><th>상태</th></tr></thead>
      <tbody>{data.rows.map((r) => <tr key={r.bid_no + r.bid_ord}><td><button className="link" onClick={() => open(`${r.bid_no}~${r.bid_ord}`)}>{r.name}</button>{r.keywords && <small className="muted"><br />{r.keywords}</small>}</td>
        <td>{r.demand_org || r.notice_org || '—'}</td><td>{r.kind || '—'}</td><td>{fmtDate(r.closes_at)} <small>{dday(r.closes_at)}</small></td><td>{fmtWon(r.budget)}</td>
        <td><span className={`ax-badge ${STATUS[r.status][1]}`}>{STATUS[r.status][0]}</span></td></tr>)}</tbody></table></div>
      <Pager page={page} more={data.more} busy={Boolean(w.busy)} change={(p) => load(p, f)} /></> : <p className="portal-empty">조건에 맞는 공고가 없습니다.{manage ? ' ‘지금 수집’ 또는 ‘공고 직접 추가’를 사용하세요.' : ''}</p>)}
  </section>;
}

function Detail({ bidKey, back }) {
  const [no, ord] = bidKey.split('~');
  const w = useWork(), task = useTask(), fillTask = useTask();
  const [bid, setBid] = useState(null);
  const [rfp, setRfp] = useState(null);   // { name, template(File|null), analysis, text, quals }
  const [staff, setStaff] = useState([]), [perf, setPerf] = useState([]), [rec, setRec] = useState(null), [notice, setNotice] = useState('');
  const candidates = useCandidates(Boolean(rfp));
  useEffect(() => { w.run('공고 불러오는 중', async () => setBid((await workApi('bids', { query: { no, ord } })).bid)); }, [no, ord, w.run]);

  const upload = ([file]) => task.run(async (progress) => {
    setRfp(null); setStaff([]); setPerf([]); setRec(null); setNotice(''); fillTask.setResult(null);
    const isPdf = /\.pdf$/i.test(file.name);
    const doc = /\.hwp$/i.test(file.name) ? await convertLegacyHwp(file, progress) : file;
    if (doc.size > 4 * 1024 * 1024) throw new Error('4MB 이하 문서만 분석할 수 있습니다. 필요한 쪽만 남겨 올려 주세요.');
    const form = new FormData(); form.set('file', doc);
    let analysis = null, text;
    if (isPdf) text = (await call('text', form, progress)).text;
    else { analysis = await call('analyze', form, progress); text = analysis.recommendationText; }
    const { qualifications } = await workApi('bids', { body: { action: 'qualify', text } });
    const body = analysis ? [...qualifications] : qualifications;
    setRfp({ name: file.name, template: isPdf ? null : doc, analysis, text, quals: body });
    return true;
  });
  const recommend = () => fillTask.run(async (progress) => {
    const r = await call('recommend', { name: bid.name, body: rfp.text }, progress);
    setRec(r);
    const sel = rfp.analysis ? suggestedSelection(rfp.analysis.analysis.tables, r) : { staff: r.people.map((p) => p.id).filter(Boolean).slice(0, 5), performance: r.matches.map((m) => m.id).filter(Boolean).slice(0, 10) };
    setStaff(sel.staff); setPerf(sel.performance);
    setNotice(`인력 ${sel.staff.length}명, 실적 ${sel.performance.length}건을 골랐습니다. 요건 충족 여부와 건수를 직접 확인해 주세요.`);
    return r;
  });
  const fill = (preview) => fillTask.run(async (progress) => {
    const form = new FormData();
    form.set('file', rfp.template); form.set('staffIds', JSON.stringify(staff)); form.set('performanceIds', JSON.stringify(perf)); if (preview) form.set('preview', '1');
    const r = await call('fill', form, progress);
    if (!preview && r.dataBase64) download(r.dataBase64, r.fileName, 'application/octet-stream');
    return { fill: r };
  });
  const toProposal = () => {
    try { sessionStorage.setItem(packKey, JSON.stringify({ bidName: bid.name, text: rfp?.text ?? '', forms: rfp?.analysis?.requirements.forms ?? [], staffIds: staff, performanceIds: perf })); } catch {}
    window.location.href = '/proposal';
  };
  if (!bid) return <section className="portal-card"><button onClick={back}>← 공고 목록</button><Feedback {...w} /></section>;
  const [label, tone] = STATUS[bid.status];
  const forms = rfp?.analysis?.requirements.forms ?? [];
  const tables = rfp?.analysis?.analysis.tables ?? [];
  const canFill = Boolean(rfp?.template && staff.length + perf.length);
  return <>
    <section className="portal-card">
      <button onClick={back}>← 공고 목록</button>
      <h2>{bid.name} <span className={`ax-badge ${tone}`}>{label}</span></h2>
      <p className="muted">{[bid.demand_org || bid.notice_org, bid.kind, bid.method, `마감 ${fmtDate(bid.closes_at)} (${dday(bid.closes_at)})`, `예산 ${fmtWon(bid.budget)}`].filter(Boolean).join(' · ')}</p>
      {bid.url && <a href={bid.url} target="_blank" rel="noopener noreferrer">나라장터 원문 열기 →</a>}
      <h3>1. 나라장터 공고 자료 <Help label="공고 자료">나라장터에서 내려받은 제안요청서(HWP·HWPX·PDF)를 아래 2단계에 올리면 자동으로 읽습니다. HWP는 브라우저에서 HWPX로 바꿔 분석합니다.</Help></h3>
      {bid.attachments.length ? <ul>{bid.attachments.map((a) => <li key={a.url}><a href={a.url} target="_blank" rel="noopener noreferrer">{a.name}</a> <small className="muted">{/\.hwpx$/i.test(a.name) ? '바로 채우기 가능' : /\.hwp$/i.test(a.name) ? '올리면 HWPX로 변환' : /\.pdf$/i.test(a.name) ? '읽기 전용' : /\.zip$/i.test(a.name) ? '압축 해제 후 올리세요' : ''}</small></li>)}</ul>
        : <p className="muted">수집된 첨부 목록이 없습니다. 나라장터 원문에서 내려받아 주세요.</p>}
      <h3>2. 제안요청서 올리기</h3>
      <DropZone accept=".hwp,.hwpx,.pdf" label="제안요청서 파일 올리기" hint="HWP · HWPX · PDF 파일을 끌어다 놓거나 눌러서 선택하세요." disabled={task.busy} onFiles={upload} />
      <Status t={task} />
    </section>
    {rfp && <section className="portal-card" style={{ marginTop: 16 }}>
      <h3>3. 참가자격 · 실적요건 <Help label="참가자격">문서 문장 그대로 보여 줍니다. 수치 조건(예: 3건 이상)이 있는 문장을 위에 둡니다. 충족 여부는 담당자가 판단하세요.</Help></h3>
      {rfp.quals.length ? <ol>{rfp.quals.map((q) => <li key={q.text}>{q.text} {q.numeric && <span className="ax-badge warn">수치 조건</span>}</li>)}</ol> : <p className="muted">참가자격으로 보이는 문장을 찾지 못했습니다. 원문을 확인해 주세요.</p>}
      {!!rfp.analysis?.requirements.requirements.length && <details><summary>그 밖의 요건 {rfp.analysis.requirements.requirements.length}건 (원문 위치 포함)</summary>
        <ul>{rfp.analysis.requirements.requirements.map((r) => <li key={r.text}>{r.text} <small className="muted">{r.location}</small></li>)}</ul></details>}
      <h3>4. 이 공고에 필요한 서식</h3>
      {rfp.analysis ? (forms.length ? <div className="table-wrap"><table><thead><tr><th>서식</th><th>종류</th><th>처리</th></tr></thead>
        <tbody>{forms.map((f) => <tr key={f.number + f.title}><td>서식 {f.number} · {f.title}</td><td>{f.label}</td><td>{FORM_HELP[f.kind]}</td></tr>)}</tbody></table></div>
        : <p className="muted">서식 목차를 찾지 못했습니다. 문서 안의 표 {tables.length}개를 기준으로 채울 수 있습니다.</p>)
        : <p className="muted">PDF는 읽기 전용이라 서식 목록과 자동 채우기를 지원하지 않습니다. HWP/HWPX 파일을 올려 주세요.</p>}
      <h3>5. 제출할 실적 · 인력 고르기</h3>
      <div className="portal-actions"><button className="primary" disabled={fillTask.busy} onClick={recommend}>추천으로 자동 선택</button>
        <Help label="추천">공고명과 본문으로 유사 실적(제목 유사도·분야·발주처·최근성)을 찾고, 재직 인력을 근속 순으로 보여 줍니다. 요건 충족을 보증하지 않습니다.</Help></div>
      {notice && <p className="rfp-ok" role="status">{notice}</p>}
      {rec?.requirement && <p className="muted">요구 경력 {rec.requirement.years}년 이상 감지됨</p>}
      {candidates.pending && <p className="muted">인력·실적 조회 중…</p>}{candidates.error && <p className="portal-error" role="alert">{candidates.error}</p>}
      {candidates.data && <div className="rfp-grid">
        <CandidateList label="재직 인력" rows={candidates.data.staff} values={staff} setValues={setStaff} describe={(r) => [r.name, r.department].filter(Boolean).join(' · ')} />
        <CandidateList label="실적" rows={candidates.data.performance} values={perf} setValues={setPerf} describe={(r) => [r.taskName || '제목 미기재', r.year].filter(Boolean).join(' · ')} /></div>}
      <div className="portal-actions" style={{ marginTop: 12 }}>
        <button disabled={fillTask.busy || !canFill} onClick={() => fill(true)}>채우기 검증</button>
        <button className="primary" disabled={fillTask.busy || !canFill} onClick={() => fill(false)}>서식 자동작성·내려받기</button>
        <button disabled={staff.length + perf.length === 0} onClick={toProposal}>제안서 구성으로 →</button>
        <Link href="/rfp?tool=fill">서식 도구 열기</Link></div>
      <Status t={fillTask} />
      {fillTask.result?.fill && <div className={fillTask.result.fill.downloadBlocked ? 'rfp-err' : 'rfp-ok'}>
        <strong>{fillTask.result.fill.downloadBlocked ? '일부 자료가 미반영되어 다운로드를 보류했습니다.' : '산출물 재열기 검증 통과'}</strong>
        <div>채운 셀 {fillTask.result.fill.report.filledCells} · 채운 행 {fillTask.result.fill.report.filledRows} · 미반영 {fillTask.result.fill.report.unfilled.length}</div>
        <ul>{fillTask.result.fill.report.warnings.map((x) => <li key={x}>{x}</li>)}</ul></div>}
    </section>}
  </>;
}

export default function BidsClient({ manage, initialBid }) {
  const [bid, select] = useWorkspaceSection('bid', '', initialBid);
  return bid ? <Detail key={bid} bidKey={bid} back={() => select('')} /> : <List manage={manage} open={select} />;
}
