'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import WorkspaceShell, { BackLink, useWorkspaceSection } from './WorkspaceShell';
import { models } from '../lib/records.mjs';
import { DataCheck, PeopleCharts, PerformanceCharts } from './ChartCards';
import DisplaySettings from './DisplaySettings';

const roleLabels = {
  owner: 'Owner',
  editor: 'Editor · 내 데이터',
  editor_all: 'Editor · 전체 데이터',
  member: 'Member · 내 데이터',
};

async function api(url, options) {
  const response = await fetch(url, { cache: 'no-store', ...options });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || '요청을 처리하지 못했습니다.');
  return result;
}

function submit(url, payload) {
  return api(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
}

function useActivity() {
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState(null);
  const run = useCallback(async (label, action) => {
    setBusy(label);
    setMessage(null);
    try {
      await action();
    } catch (error) {
      setMessage({ text: error.message, error: true });
    } finally {
      setBusy('');
    }
  }, []);
  return { busy, message, setMessage, run };
}

function Feedback({ busy, message }) {
  return <>
    {busy && <div className="portal-progress" role="status"><progress aria-label={busy} /><span>{busy}</span></div>}
    {message && <p className={message.error ? 'portal-error' : 'portal-success'} role={message.error ? 'alert' : 'status'}>{message.text}</p>}
  </>;
}

function Profile() {
  const status = useActivity();
  const [session, setSession] = useState(null);
  const { run } = status;
  const load = useCallback(() => run('프로필 불러오는 중', async () => setSession(await api('/api/portal'))), [run]);
  useEffect(() => { load(); }, [load]);
  function save(event) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    status.run('프로필 저장 중', async () => {
      await submit('/api/portal', fields);
      status.setMessage({ text: '프로필을 저장했습니다.' });
    });
  }
  return <section className="portal-card">
    <h2>내 프로필</h2>
    <p className="muted">업무에 사용할 이름과 부서를 입력하세요.</p>
    <Feedback {...status} />
    {session ? <form className="portal-form" onSubmit={save}>
      <label>확인된 이메일<input readOnly value={session.email} /></label>
      <label>이름<input name="display_name" maxLength={120} defaultValue={session.profile.display_name ?? ''} placeholder={session.suggestion?.name ?? ''} /></label>
      <label>부서<input name="department" maxLength={120} defaultValue={session.profile.department ?? ''} placeholder={session.suggestion?.department ?? ''} /></label>
      <div className="portal-actions"><button className="primary" disabled={Boolean(status.busy)}>프로필 저장</button></div>
    </form> : !status.busy && <button onClick={load}>다시 불러오기</button>}
  </section>;
}

function Paging({ page, more, busy, change }) {
  return <div className="portal-actions portal-pages">
    <button disabled={page === 0 || busy} onClick={() => change(page - 1)}>이전</button>
    <span>{page + 1} 페이지</span>
    <button disabled={!more || busy} onClick={() => change(page + 1)}>다음</button>
  </div>;
}

function RosterForm({ kind, fields, record, session, busy, save, cancel }) {
  return <form className="portal-form portal-edit" onSubmit={(event) => {
    event.preventDefault();
    save(Object.fromEntries(new FormData(event.currentTarget)));
  }}>
    <h3>{record ? '항목 수정' : '새 항목'}</h3>
    {fields.filter(({ key }) => session.manage || key !== 'owner_email').map((field) => {
      const { key, label, required, values, date, email, max } = field;
      return <label key={key}>{label}
        {values
          ? <select name={key} defaultValue={record?.[key] ?? values[0]}>{values.map((value) => <option key={value}>{value}</option>)}</select>
          : <input name={key} required={required} type={date ? 'date' : email ? 'email' : 'text'}
            maxLength={max} defaultValue={record?.[key] ?? ''} readOnly={Boolean(record && key === fields[0].key)}
            placeholder={kind === 'performance' && key === 'record_key' && !record ? '비워 두면 자동 생성' : undefined} />}
      </label>;
    })}
    <div className="portal-actions">
      <button className="primary" disabled={busy}>저장</button>
      <button type="button" disabled={busy} onClick={cancel}>닫기</button>
    </div>
  </form>;
}

function ImportPanel({ kind, fields, setStatus, refresh }) {
  const [file, setFile] = useState(null);
  const [fileVersion, setFileVersion] = useState(0);
  const [preview, setPreview] = useState(null);
  const [selectedSheet, setSelectedSheet] = useState('');
  const [previewPage, setPreviewPage] = useState(0);
  const { run, busy, setMessage } = setStatus;
  const url = `/api/workbooks/${kind}`;

  function inspect(sheet = selectedSheet) {
    if (!file) return;
    run('통합 문서 검증 중', async () => {
      setPreview(null);
      setPreviewPage(0);
      const form = new FormData();
      form.set('file', file);
      if (sheet) form.set('sheet', sheet);
      const result = await api(`${url}?operation=preview`, { method: 'POST', body: form });
      setPreview(result);
      setSelectedSheet(result.selected ?? '');
    });
  }

  function apply() {
    run('검증된 행 반영 중', async () => {
      const result = await submit(`${url}?operation=apply`, { rows: preview.rows });
      setPreview(null);
      setFile(null);
      setFileVersion((current) => current + 1);
      setSelectedSheet('');
      await refresh(0);
      setMessage({ text: `${result.applied}행을 반영했습니다.` });
    });
  }

  return <details className="portal-import">
    <summary>엑셀 가져오기</summary>
    <p className="muted">XLSX 또는 XLSM · 최대 3MB · 시트당 최대 1,500행</p>
    <div className="portal-actions">
      <input key={fileVersion} type="file" aria-label="가져올 엑셀 파일" accept=".xlsx,.xlsm" disabled={Boolean(busy)} onChange={(event) => {
        setFile(event.target.files?.[0] ?? null);
        setPreview(null);
        setSelectedSheet('');
      }} />
      <button disabled={!file || Boolean(busy)} onClick={() => inspect()}>업로드 및 검증</button>
      <a href={`${url}?template=1`}>양식 다운로드</a>
    </div>
    {preview && <>
      {preview.sheets.length > 1 && <label>가져올 시트
        <select value={selectedSheet} disabled={Boolean(busy)} onChange={(event) => inspect(event.target.value)}>
          <option value="" disabled>시트 선택</option>
          {preview.sheets.map((sheet) => <option key={sheet}>{sheet}</option>)}
        </select>
      </label>}
      {preview.selected && <>
        <p>{preview.rows.length}행 검증 완료 · 오류 {preview.issues.length}행</p>
        {preview.issues.length > 0 && <ul className="portal-error portal-issues">
          {preview.issues.map(({ number, messages }, index) => <li key={index}>{number ? `${number}행 · ` : ''}{messages.join(' ')}</li>)}
        </ul>}
        {preview.rows.length > 0 && <>
          <div className="table-wrap"><table>
            <thead><tr>{fields.map(({ key, label }) => <th key={key} scope="col">{label}</th>)}</tr></thead>
            <tbody>{preview.rows.slice(previewPage * 20, previewPage * 20 + 20).map((row) =>
              <tr key={row[fields[0].key]}>{fields.map(({ key }) => <td key={key}>{row[key] ?? '—'}</td>)}</tr>)}</tbody>
          </table></div>
          {preview.rows.length > 20 && <Paging page={previewPage} more={(previewPage + 1) * 20 < preview.rows.length} busy={Boolean(busy)} change={setPreviewPage} />}
        </>}
        {!preview.issues.length && preview.rows.length > 0 && <div className="portal-actions">
          <button className="primary" disabled={Boolean(busy)} onClick={apply}>{preview.rows.length}행 반영</button>
          <span className="muted">같은 식별자의 항목은 가져온 값으로 갱신됩니다.</span>
        </div>}
      </>}
    </>}
  </details>;
}

function Records({ kind, session }) {
  const status = useActivity();
  const { run, busy, setMessage } = status;
  const [result, setResult] = useState(null);
  const [editor, setEditor] = useState(null);
  const [showAll, setShowAll] = useState(false);
  const [filters, setFilters] = useState(() => ({ q: typeof window === 'undefined' ? '' : new URLSearchParams(window.location.search).get('q') || '', year: '', department: '', status: '' }));
  const { fields, label } = models[kind];
  const url = `/api/portal/${kind}`;
  const primary = fields[0].key;
  const editable = session.manage || kind === 'performance';
  const common = kind === 'people'
    ? ['name', 'department', 'position', 'work_type', 'employment_status', 'email']
    : ['title', 'evidence_status', 'department', 'year', 'issuer', 'contract_period'];
  const visibleFields = showAll ? fields : fields.filter(({ key }) => common.includes(key));

  const refresh = useCallback(async (page, active = filters) => {
    const params = new URLSearchParams({ page, ...Object.fromEntries(Object.entries(active).filter(([, value]) => value)) });
    setResult({ ...await api(`${url}?${params}`), page });
  }, [url, filters]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { run('목록 불러오는 중', () => refresh(0)); }, [run, url]); // eslint-disable-line react-hooks/exhaustive-deps
  const search = (event) => { event.preventDefault(); run('검색 중', () => refresh(0)); };

  function changeState(row, field, value) {
    run('상태 저장 중', async () => {
      await submit(url, { action: 'status', key: row[primary], field, value });
      await refresh(result.page);
      setMessage({ text: '상태를 변경했습니다.' });
    });
  }

  function save(row) {
    run('항목 저장 중', async () => {
      await submit(url, { action: editor.record ? 'edit' : 'create', row, key: editor.record?.[primary] });
      setEditor(null);
      await refresh(result?.page ?? 0);
      setMessage({ text: '항목을 저장했습니다.' });
    });
  }

  return <section className="portal-card">
    <div className="portal-heading">
      <div><h2>{label}</h2><p className="muted">{session.manage ? '전체 데이터' : '내 데이터'}</p></div>
      <div className="portal-actions">
        <button type="button" aria-pressed={showAll} onClick={() => setShowAll(current => !current)}>{showAll ? '주요 열만 보기' : '전체 열 보기'}</button>
        <a className="portal-download" href={`/api/workbooks/${kind}`}>XLSX 내려받기</a>
        {editable && <button className="primary" disabled={Boolean(busy)} onClick={() => setEditor({})}>새 항목</button>}
      </div>
    </div>
    <Feedback {...status} />
    <form className="ax-filters" onSubmit={search} role="search">
      <label>{kind === 'people' ? '이름 검색' : '사업명·발주처 검색'}<input type="search" value={filters.q} onChange={(e) => setFilters({ ...filters, q: e.target.value })} /></label>
      {kind === 'performance' && <label>연도<input inputMode="numeric" maxLength={4} style={{ width: 80 }} value={filters.year} onChange={(e) => setFilters({ ...filters, year: e.target.value.replace(/\D/g, '') })} /></label>}
      {kind === 'people' && <><label>부서<input value={filters.department} onChange={(e) => setFilters({ ...filters, department: e.target.value })} /></label>
        <label>재직상태<select value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })}><option value="">전체</option><option>재직</option><option>퇴사</option></select></label></>}
      <button disabled={Boolean(busy)}>검색</button>
      <button type="button" disabled={Boolean(busy)} onClick={() => { const empty = { q: '', year: '', department: '', status: '' }; setFilters(empty); run('목록 불러오는 중', () => refresh(0, empty)); }}>초기화</button>
    </form>
    {session.manage && <ImportPanel kind={kind} fields={fields} setStatus={status} refresh={refresh} />}
    {editor && <RosterForm key={editor.record?.[primary] ?? 'new'} kind={kind} fields={fields} record={editor.record}
      session={session} busy={Boolean(busy)} save={save} cancel={() => setEditor(null)} />}
    {result && (result.rows.length ? <>
      <div className="table-wrap"><table>
        <thead><tr>{visibleFields.map(({ key, label }) => <th key={key} scope="col">{label}</th>)}{editable && <th scope="col">관리</th>}</tr></thead>
        <tbody>{result.rows.map((row) => <tr key={row[primary]}>
          {visibleFields.map(({ key, label, values }) => <td key={key}>{values && session.manage
            ? <select aria-label={`${row.name} ${label}`} value={row[key]} disabled={Boolean(busy)}
              onChange={(event) => changeState(row, key, event.target.value)}>{values.map((value) => <option key={value}>{value}</option>)}</select>
            : row[key] ?? '—'}</td>)}
          {editable && <td><button disabled={Boolean(busy)} onClick={() => setEditor({ record: row })}>수정</button></td>}
        </tr>)}</tbody>
      </table></div>
      <Paging page={result.page} more={result.more} busy={Boolean(busy)} change={(page) => run('목록 불러오는 중', () => refresh(page))} />
    </> : <p className="portal-empty">표시할 {label} 항목이 없습니다.</p>)}
  </section>;
}

const roleGroups = [
  ['owner', 'Owner', '전체 자료와 계정 권한을 관리하고 증명서 메일을 발송합니다.'],
  ['editor', 'Editor', '사내 계정 기본 권한은 본인 자료입니다. Owner가 전체 열람을 부여하면 자료 전체를 관리할 수 있습니다.'],
  ['member', 'Member', '확인된 이메일과 연결된 본인 명부·실적만 볼 수 있습니다.'],
  ['pending', 'Guest', '승인 대기 상태입니다. 업무 자료 접근은 승인 후 열립니다.'],
];

function Access({ session }) {
  const status = useActivity();
  const [current, selectGroup] = useWorkspaceSection('role', 'owner');
  const group = roleGroups.some(([id]) => id === current) ? current : 'owner';
  const [result, setResult] = useState(null);
  const [changes, setChanges] = useState({});
  const { run, busy, setMessage } = status;
  const refresh = useCallback(async page => {
    setResult({ ...await api(`/api/access?group=${group}&page=${page}`), group, page });
  }, [group]);

  useEffect(() => { run('역할별 계정 불러오는 중', () => refresh(0)); }, [run, refresh]);

  function decide(record, decision) {
    run('접근 권한 저장 중', async () => {
      await submit('/api/access', { email: record.email, decision });
      setChanges({});
      await refresh(0);
      setMessage({ text: '접근 권한을 변경했습니다.' });
    });
  }

  return <section className="portal-card">
    <h2>설정 · 계정 및 권한</h2>
    <div className="ax-role-grid" aria-label="권한별 설명과 계정 목록">
      {roleGroups.map(([id, label, description]) => <button className="ax-tile" type="button" key={id}
        disabled={Boolean(busy)} aria-pressed={group === id} onClick={() => { setChanges({}); selectGroup(id); }}>
        <strong>{label}</strong><span>{description}</span>
      </button>)}
    </div>
    <Feedback {...status} />
    {result?.group === group && <>
      <h3>{roleGroups.find(([id]) => id === group)[1]} 계정 · {Number(result.rows[0]?.total ?? 0)}개</h3>
      {result.rows.length ? <div className="table-wrap"><table>
        <thead><tr><th scope="col">계정</th><th scope="col">현재 권한</th><th scope="col">새 권한</th></tr></thead>
        <tbody>{result.rows.map(row => {
          const label = roleLabels[row.account_role] ?? 'Guest · 승인 대기';
          const chosen = changes[row.email] ?? row.account_role;
          return <tr key={row.email}>
            <td>{row.display_name && <strong>{row.display_name}<br /></strong>}{row.email}
              {!row.registered && <small><br />첫 로그인 전</small>}</td>
            <td>{label}</td>
            <td>{row.email === session.email ? <span className="muted">현재 로그인 계정</span> :
              <div className="portal-actions">
                <select aria-label={`${row.email} 새 권한`} value={chosen} disabled={Boolean(busy)}
                  onChange={event => setChanges({ ...changes, [row.email]: event.target.value })}>
                  {row.account_role === 'editor' && <option value="editor">Editor · 본인 자료</option>}
                  <option value="owner">Owner</option>
                  <option value="editor_all">Editor · 전체 자료</option>
                  <option value="member">Member · 본인 자료</option>
                  <option value="pending">Guest · 승인 대기</option>
                </select>
                <button className="primary" disabled={Boolean(busy) || chosen === row.account_role}
                  onClick={() => decide(row, chosen)}>적용</button>
              </div>}
            </td>
          </tr>;
        })}</tbody>
      </table></div> : <p className="portal-empty">이 역할에 표시할 계정이 없습니다.</p>}
      {(result.page > 0 || result.more) &&
        <Paging page={result.page} more={result.more} busy={Boolean(busy)} change={page => run('계정 목록 불러오는 중', () => refresh(page))} />}
    </>}
  </section>;
}

// [주소 또는 화면 id, 이름, 설명, 권한, 묶음]
const workspaceActions = [
  ['/bids', '입찰공고', '나라장터 공고를 보고 참가자격·필요 서식·실적과 인력 선택까지 이어서 진행합니다.', null, '제안·입찰'],
  ['/rfp?tool=fill', '제안서 서식 자동작성', 'HWP·HWPX 서식에 인력과 실적을 반영합니다.', null, '제안·입찰'],
  ['/rfp?tool=rec', '실적·인력 추천', '과업에 맞는 실적과 참여인력으로 조직도 초안을 만듭니다.', null, '제안·입찰'],
  ['/proposal', '제안서 구성', '요건에서 슬라이드 구성을 만들고 PPT 초안을 내려받습니다.', null, '제안·입찰'],
  ['/documents', '입찰서류', '행정서류 유효기간을 확인하고 만료 전에 알아봅니다.', null, '제안·입찰'],
  ['/rfp?tool=text', '제안요청서 읽기·개정 비교', '요청서 본문을 읽고 개정 전후를 비교합니다.', null, '제안·입찰'],
  ['people', '통합명부', '상근·비상근과 재직 상태를 관리하고 엑셀로 업데이트합니다.', null, '인력·실적'],
  ['/organization', '조직도', '부서별 재직 인력을 펼쳐 보고 검색합니다.', null, '인력·실적'],
  ['performance', '수행실적', '실적을 검색하고 증빙 발급 상태를 관리합니다.', null, '인력·실적'],
  ['/certificates', '증명서 발급', '명부에서 재직·경력증명서를 HWPX·PDF로 발급하고 메일로 보냅니다.', 'manage', '증명서'],
  ['/leave', '휴가·연차', '보상휴가 잔여와 소멸 임박, 연차 소진 기한을 확인합니다.', null, '경영지원'],
  ['/expenses', '법인카드', '영수증을 찍어 용도를 기록합니다.', null, '경영지원'],
  ['profile', '내 프로필', '내 이름과 부서를 관리합니다.', null, '설정'],
  ['access', '계정 및 권한', '접근 요청을 확인하고 권한을 관리합니다.', 'owner', '설정'],
];

const won = (n) => `${Math.round(Number(n || 0) / 1e6).toLocaleString()}백만원`;

function Dashboard({ manage }) {
  const [data, setData] = useState(null);
  const [q, setQ] = useState('');
  const [found, setFound] = useState(null);
  useEffect(() => { api('/api/work/dashboard').then(setData).catch(() => setData({ error: true })); }, []);
  useEffect(() => {
    if (q.trim().length < 2) { setFound(null); return undefined; }
    const timer = setTimeout(() => api(`/api/work/search?q=${encodeURIComponent(q.trim())}`).then(setFound).catch(() => setFound({ groups: [] })), 250);
    return () => clearTimeout(timer);
  }, [q]);
  const d = data && !data.error ? data : null;
  return <>
    <div className="portal-card ax-search">
      <label>무엇을 찾으세요? <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="실적, 인력, 입찰공고, 입찰서류 검색 (2글자 이상)" style={{ width: '100%', display: 'block', marginTop: 6 }} /></label>
      {found && (found.groups.length ? found.groups.map((g) => <div key={g.label}><h3 className="ax-section-title">{g.label}</h3>
        <ul>{g.rows.map((r) => <li key={r.key}><Link href={r.href}>{r.title}</Link> <span className="muted">{r.sub}</span></li>)}</ul></div>)
        : <p className="muted">검색 결과가 없습니다.</p>)}
    </div>
    {d && <div className="ax-stats" aria-label="현황 요약">
      {manage && <div className="ax-stat"><small>재직 인력</small><strong>{d.people.active}명</strong><small>상근 {d.people.fulltime} · 비상근 {d.people.parttime}</small></div>}
      <div className="ax-stat"><small>수행실적</small><strong>{d.performance.total}건</strong><small>{d.performance.amount > 0 ? `합계 ${won(d.performance.amount)} · ` : ''}발주처 {d.performance.clients}곳</small></div>
      <div className={`ax-stat${d.bids.urgent ? ' warn' : ''}`}><small>진행 중 입찰공고</small><strong>{d.bids.open}건</strong><small>3일 내 마감 {d.bids.urgent}건</small></div>
      <div className={`ax-stat${d.documents.expired + d.documents.imminent ? ' warn' : ''}`}><small>입찰서류</small><strong>{d.documents.expired + d.documents.imminent}건 확인</strong><small>만료 {d.documents.expired} · 임박 {d.documents.imminent}</small></div>
      <div className="ax-stat"><small>이번 달 법인카드</small><strong>{d.expenses_month.count}건</strong><small>{Number(d.expenses_month.amount).toLocaleString()}원</small></div>
    </div>}
    <section aria-label="실적·인력 차트"><h2 className="ax-section-title">실적·인력 한눈에 보기</h2>
      <PerformanceCharts />{manage && <PeopleCharts />}</section>
    {d?.urgent_bids.length > 0 && <div className="portal-card"><h2>마감이 가까운 입찰공고</h2><ul>{d.urgent_bids.map((b) =>
      <li key={b.bid_no + b.bid_ord}><Link href={`/bids?no=${encodeURIComponent(b.bid_no)}&ord=${encodeURIComponent(b.bid_ord)}`}>{b.name}</Link> <span className="muted">{new Date(b.closes_at).toLocaleString('ko-KR')}</span></li>)}</ul></div>}
  </>;
}

export default function Portal({ authError, initialSession, initialView }) {
  const [session, setSession] = useState(initialSession);
  const [section, select] = useWorkspaceSection('view', 'home', initialView);
  const status = useActivity();
  const { run } = status;
  const refresh = useCallback(() => run('세션 확인 중', async () => setSession(await api('/api/portal'))), [run]);
  const active = Object.hasOwn(roleLabels, session?.role);
  const owner = session?.role === 'owner';
  const tab = ['people', 'performance', 'profile', ...(owner ? ['access'] : [])].includes(section) ? section : 'home';
  const actions = workspaceActions.filter(([, , , access]) => !access || (access === 'manage' ? session?.manage : owner));
  const groups = [...new Set(actions.map((action) => action[4]))];

  return <WorkspaceShell active={active ? tab : null} owner={owner} onSection={select}
    role={active ? roleLabels[session.role] : null} signout={session && session.role !== 'signed_out'}>
    <Feedback {...status} />
    {authError && <p className="portal-error" role="alert">{authError}</p>}
    {active ? <>
      {tab === 'home' ? <>
        <section className="ax-hero"><h1>오늘의 기획실</h1><p>인력·실적·제안·입찰·증명서·경영지원 업무를 한곳에서 처리합니다.</p></section>
        <Dashboard manage={session.manage} />
        {groups.map((group) => <section key={group}><h2 className="ax-section-title">{group}</h2>
          <div className="ax-grid">{actions.filter((action) => action[4] === group).map(([id, label, description]) => {
            const content = <><strong>{label}</strong><span>{description}</span><b aria-hidden="true">→</b></>;
            return id.startsWith('/')
              ? <Link className="ax-tile" href={id} key={id}>{content}</Link>
              : <button className="ax-tile" key={id} onClick={() => select(id)}>{content}</button>;
          })}</div></section>)}
      </> : <><BackLink />
        {tab === 'performance' && <><PerformanceCharts filterable /><DataCheck kind="performance" /></>}
        {tab === 'people' && session.manage && <><PeopleCharts /><DataCheck kind="people" /></>}
        {['people', 'performance'].includes(tab) && <Records key={tab} kind={tab} session={session} />}
        {tab === 'profile' && <Profile />}
        {tab === 'access' && owner && <><DisplaySettings /><Access session={session} /></>}
      </>}
    </> : session && <section className="portal-card portal-signin">
      <h1>{session.role === 'pending' ? '관리자 승인 대기' : session.role === 'unverified' ? '이메일 확인이 필요합니다' : 'INTWEEN Atlas'}</h1>
      {session.role === 'pending' && <><p>Owner가 요청을 승인하면 업무 메뉴에 접근할 수 있습니다.</p><button onClick={refresh} disabled={Boolean(status.busy)}>승인 상태 확인</button></>}
      {session.role === 'unverified' && <p>이메일 확인을 마친 Google 계정으로 다시 로그인해 주세요.</p>}
      {session.role === 'signed_out' && <>
        <p>회사 업무에 접속하려면 Google 계정으로 로그인하세요.</p>
        <form method="post" action="/auth/google"><button className="primary">Google로 계속</button></form>
        <details className="ax-demo-entry"><summary>아이디·비밀번호로 데모 로그인</summary>
          <form method="post" action="/auth/demo">
            <label>아이디<input name="id" autoComplete="username" required maxLength={32} /></label>
            <label>비밀번호<input name="password" type="password" autoComplete="current-password" required maxLength={72} /></label>
            <button>데모 로그인</button>
          </form>
        </details>
      </>}
    </section>}
    {session?.role === 'unavailable' && <button onClick={() => window.location.reload()}>서비스 연결 다시 확인</button>}
  </WorkspaceShell>;
}
