'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, Feedback, submit, useActivity } from '../../../components/portal-ui';

/** 출입번호 관리: 4자리 번호, 사용자, 연결할 구성원(선택), 등록 여부. 한 사람에게 여러 장 가능. */
export default function CardsClient() {
  const status = useActivity();
  const { run, setMessage } = status;
  const [rows, setRows] = useState(null);
  const [people, setPeople] = useState([]);
  const [editing, setEditing] = useState(null); // {} 새 항목 | 행 수정
  const [q, setQ] = useState('');
  const load = useCallback(async () => {
    const [cards, dir] = await Promise.all([api('/api/access-cards'), api('/api/people')]);
    setRows(cards.rows); setPeople(dir.rows);
  }, []);
  useEffect(() => { run('불러오는 중', load); }, [run, load]);
  const nameOf = (id) => people.find((p) => p.employee_id === id)?.name;
  const shown = (rows ?? []).filter((r) => !q || [r.access_no, r.holder_name, r.department, nameOf(r.employee_id)].some((v) => String(v ?? '').includes(q.trim())));

  function save(event) {
    event.preventDefault();
    const row = Object.fromEntries(new FormData(event.currentTarget));
    row.registered = row.registered === 'on';
    run('저장 중', async () => {
      await submit('/api/access-cards', { action: editing.access_no ? 'update' : 'create', row });
      setEditing(null); await load(); setMessage({ text: '저장했습니다.' });
    });
  }
  const remove = (r) => window.confirm(`출입번호 ${r.access_no}를 지울까요?`) && run('삭제 중', async () => {
    await submit('/api/access-cards', { action: 'delete', access_no: r.access_no }); await load();
  });
  return <>
    <div className="portal-intro"><h1>출입번호</h1><p className="muted">출입번호는 4자리입니다. 구성원을 연결하면 그 사람의 프로필에 나타납니다(한 사람이 여러 번호 가능).</p></div>
    <Feedback {...status} />
    <section className="portal-card">
      <div className="portal-heading">
        <label className="il-search" style={{ margin: 0 }}>검색<input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="번호·이름·부서" /></label>
        <button className="primary" type="button" onClick={() => setEditing({})}>+ 새 출입번호</button>
      </div>
      {editing && <form className="portal-form portal-edit" onSubmit={save} key={editing.access_no ?? 'new'}>
        <label>번호(4자리)<input name="access_no" required pattern="\d{4}" maxLength={4} defaultValue={editing.access_no ?? ''} readOnly={Boolean(editing.access_no)} /></label>
        <label>사용자 이름<input name="holder_name" required maxLength={60} defaultValue={editing.holder_name ?? ''} /></label>
        <label>연결할 구성원<select name="employee_id" defaultValue={editing.employee_id ?? ''}><option value="">연결 안 함</option>
          {people.map((p) => <option key={p.employee_id} value={p.employee_id}>{p.name} ({p.person_key ?? p.employee_id})</option>)}</select></label>
        <label>직위<input name="title" maxLength={60} defaultValue={editing.title ?? ''} /></label>
        <label>부서<input name="department" maxLength={120} defaultValue={editing.department ?? ''} /></label>
        <label>메모<input name="note" maxLength={300} defaultValue={editing.note ?? ''} /></label>
        <label><input type="checkbox" name="registered" defaultChecked={editing.registered} style={{ width: 'auto', display: 'inline', marginRight: 8 }} />출입 시스템에 등록됨</label>
        <div className="portal-actions"><button className="primary">저장</button><button type="button" onClick={() => setEditing(null)}>취소</button></div>
      </form>}
      {rows && (shown.length ? <div className="table-wrap"><table>
        <thead><tr><th scope="col">번호</th><th scope="col">사용자</th><th scope="col">연결된 구성원</th><th scope="col">부서·직위</th><th scope="col">등록</th><th scope="col">관리</th></tr></thead>
        <tbody>{shown.map((r) => <tr key={r.access_no}><td><strong>{r.access_no}</strong></td><td>{r.holder_name}</td><td>{nameOf(r.employee_id) ?? '—'}</td>
          <td>{[r.department, r.title].filter(Boolean).join(' · ') || '—'}</td><td>{r.registered ? '등록' : '미등록'}</td>
          <td><button type="button" onClick={() => setEditing(r)}>수정</button> <button type="button" onClick={() => remove(r)}>삭제</button></td></tr>)}</tbody>
      </table></div> : <p className="portal-empty">표시할 출입번호가 없습니다.</p>)}
    </section>
  </>;
}
