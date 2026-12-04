'use client';

import { useCallback, useEffect, useState } from 'react';
import { models } from '../lib/records.mjs';
import { api, Feedback, Paging, submit, useActivity } from './portal-ui';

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

export default function Records({ kind, session, importable = false }) {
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
    {importable && session.manage && <ImportPanel kind={kind} fields={fields} setStatus={status} refresh={refresh} />}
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

