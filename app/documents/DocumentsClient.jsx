'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Feedback, Help, useWork, workApi } from '../../components/work';

const LABEL = { expired: '만료', imminent: '임박', normal: '정상', none: '유효기간 없음' };
const TONE = { expired: 'bad', imminent: 'warn', normal: 'ok', none: '' };
const blank = { id: '', name: '', org: '', issued_on: '', expires_on: '', file_url: '', note: '' };

export default function DocumentsClient({ manage }) {
  const w = useWork();
  const [data, setData] = useState(null);
  const [q, setQ] = useState(''), [status, setStatus] = useState('');
  const [form, setForm] = useState(null);
  const load = useCallback(() => w.run('서류 불러오는 중', async () => setData(await workApi('documents'))), [w.run]);
  useEffect(() => { load(); }, [load]);
  const rows = useMemo(() => (data?.items ?? []).filter((i) => (!status || i.status === status) && (!q || `${i.name}${i.org}`.includes(q.trim()))), [data, q, status]);
  const save = (event) => {
    event.preventDefault();
    w.run('저장 중', async () => { await workApi('documents', { body: form }); setForm(null); await load(); }, '저장했습니다.');
  };
  const remove = (item) => confirm(`"${item.name}"을(를) 삭제할까요?`) && w.run('삭제 중', async () => { await workApi('documents', { body: { action: 'delete', id: item.id } }); await load(); }, '삭제했습니다.');
  return <section className="portal-card">
    <div className="portal-heading"><h2>유효기간 현황 <Help label="입찰서류">만료일만 저장하고 상태는 매번 오늘 날짜로 다시 계산합니다. 60일 이내면 ‘임박’입니다. 서류 파일은 링크로만 연결합니다.</Help></h2>
      {manage && <button className="primary" onClick={() => setForm({ ...blank })}>서류 추가</button>}</div>
    <Feedback {...w} />
    {data && <div className="ax-stats">
      <div className="ax-stat"><small>전체</small><strong>{data.summary.total}</strong></div>
      <div className={`ax-stat${data.summary.expired ? ' warn' : ''}`}><small>만료</small><strong>{data.summary.expired}</strong></div>
      <div className={`ax-stat${data.summary.imminent ? ' warn' : ''}`}><small>60일 이내 임박</small><strong>{data.summary.imminent}</strong></div></div>}
    {form && <form className="portal-edit ax-form-grid" onSubmit={save}>
      <label>서류명<input required maxLength={200} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
      <label>발급기관<input maxLength={120} value={form.org} onChange={(e) => setForm({ ...form, org: e.target.value })} /></label>
      <label>발급일<input type="date" value={form.issued_on ?? ''} onChange={(e) => setForm({ ...form, issued_on: e.target.value })} /></label>
      <label>만료일<input type="date" value={form.expires_on ?? ''} onChange={(e) => setForm({ ...form, expires_on: e.target.value })} /></label>
      <label className="wide">파일 링크<input type="url" placeholder="https://" value={form.file_url ?? ''} onChange={(e) => setForm({ ...form, file_url: e.target.value })} /></label>
      <label className="wide">비고 (‘확인필요’를 적으면 표시됩니다)<input maxLength={500} value={form.note ?? ''} onChange={(e) => setForm({ ...form, note: e.target.value })} /></label>
      <div className="portal-actions wide"><button className="primary" disabled={Boolean(w.busy)}>저장</button><button type="button" onClick={() => setForm(null)}>취소</button></div>
    </form>}
    <div className="ax-filters">
      <label>서류명·발급기관 검색<input type="search" value={q} onChange={(e) => setQ(e.target.value)} /></label>
      {['', 'expired', 'imminent', 'normal', 'none'].map((s) => <button key={s} aria-pressed={status === s} onClick={() => setStatus(s)}>{s ? LABEL[s] : '전체'}</button>)}
    </div>
    {data && (rows.length ? <div className="table-wrap"><table><thead><tr><th>서류명</th><th>발급기관</th><th>만료일</th><th>남은 일수</th><th>상태</th>{manage && <th>관리</th>}</tr></thead>
      <tbody>{rows.map((i) => <tr key={i.id}>
        <td>{i.fileUrl ? <a href={i.fileUrl} target="_blank" rel="noopener noreferrer">{i.name}</a> : i.name}{i.needsCheck && <> <span className="ax-badge warn">확인필요</span></>}</td>
        <td>{i.org || '—'}</td><td>{i.expiryDate || '—'}</td><td>{i.dday == null ? '—' : i.dday < 0 ? `${-i.dday}일 지남` : `D-${i.dday}`}</td>
        <td><span className={`ax-badge ${TONE[i.status]}`}>{LABEL[i.status]}</span></td>
        {manage && <td><button onClick={() => setForm({ id: i.id, name: i.name, org: i.org, issued_on: i.issuedDate, expires_on: i.expiryDate, file_url: i.fileUrl, note: i.note })}>수정</button> <button onClick={() => remove(i)}>삭제</button></td>}
      </tr>)}</tbody></table></div> : <p className="portal-empty">{data.items.length ? '조건에 맞는 서류가 없습니다.' : '등록된 서류가 없습니다.'}{manage ? ' ‘서류 추가’로 등록하세요.' : ''}</p>)}
  </section>;
}
