'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import Avatar from '../../../components/people/Avatar';
import { api, submit } from '../../../components/portal-ui';
import { moveCard, movesBetween, personHref, removeColumn, renameColumn, toColumns, UNASSIGNED } from '../../../lib/people.mjs';

/**
 * 조직도. 관리자(edit)는 세 가지 방법으로 옮길 수 있다.
 *  1) 마우스로 끌어놓기  2) 키보드: 카드에서 Space(집기) → ↑↓←→(이동) → Space(놓기)/Esc(취소)
 *  3) 카드 아래 '부서 이동' 선택(터치 화면용)
 * 옮긴 내용은 '변경 저장'을 눌러야 저장된다. preview 는 화면 점검용 가짜 데이터.
 */
export default function OrgChart({ manage, preview }) {
  const [rows, setRows] = useState(preview ?? null);
  const [error, setError] = useState('');
  const [original, setOriginal] = useState([]);
  const [columns, setColumns] = useState([]);
  const [filter, setFilter] = useState('');
  const [drag, setDrag] = useState(null); // 끄는 중인 관리번호
  const [over, setOver] = useState(null); // `${부서}:${자리}`
  const [grabbed, setGrabbed] = useState(null);
  const snapshot = useRef(null); // 집을 때의 배치(Esc 로 여기까지만 되돌림)
  const [newDepartment, setNewDepartment] = useState('');
  const [renaming, setRenaming] = useState(null); // { from, to }
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const [live, setLive] = useState('');
  const cardRefs = useRef(new Map());

  function load(list) {
    const active = list.filter((row) => row.employment_status !== '퇴사');
    const cols = toColumns(active);
    setOriginal(cols); setColumns(cols);
  }
  useEffect(() => {
    if (preview) { load(preview); return; }
    api('/api/people').then((d) => { setRows(d.rows); load(d.rows); }).catch((e) => setError(e.message));
  }, [preview]);

  const moves = useMemo(() => movesBetween(original, columns), [original, columns]);
  const needle = filter.trim().toLocaleLowerCase('ko');
  const matches = (p) => !needle || [p.name, p.position, p.department].some((v) => String(v ?? '').toLocaleLowerCase('ko').includes(needle));
  const total = columns.reduce((n, c) => n + c.people.length, 0);

  function place(id, department, index) {
    setColumns((current) => moveCard(current, id, department, index));
    requestAnimationFrame(() => cardRefs.current.get(id)?.focus());
  }
  const locate = (id) => {
    for (const [c, column] of columns.entries()) { const i = column.people.findIndex((p) => p.employee_id === id); if (i >= 0) return { c, i, column }; }
    return null;
  };
  function onKey(event, person) {
    if (!manage) return;
    const here = locate(person.employee_id);
    if (!here) return;
    if (grabbed !== person.employee_id) {
      if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); snapshot.current = columns; setGrabbed(person.employee_id); setLive(`${person.name} 선택됨. 화살표로 옮기고 스페이스로 놓으세요.`); }
      return;
    }
    const keys = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
    if (event.key === 'Escape') { event.preventDefault(); setGrabbed(null); if (snapshot.current) setColumns(snapshot.current); setLive('이동을 취소했습니다.'); return; }
    if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); setGrabbed(null); setLive(`${person.name}을(를) ${here.column.department} ${here.i + 1}번째에 놓았습니다.`); return; }
    if (!keys[event.key]) return;
    event.preventDefault();
    const [dc, di] = keys[event.key];
    if (dc) {
      const target = columns[here.c + dc];
      if (!target) return;
      place(person.employee_id, target.department, Math.min(here.i, target.people.length));
      setLive(`${target.department}으로 이동`);
    } else {
      const index = here.i + di;
      if (index < 0 || index >= here.column.people.length) return;
      place(person.employee_id, here.column.department, index);
      setLive(`${index + 1}번째`);
    }
  }
  function drop(event, department, index) {
    event.preventDefault();
    const id = event.dataTransfer.getData('text/plain') || drag;
    setDrag(null); setOver(null);
    if (id) setColumns((current) => moveCard(current, id, department, index));
  }
  function addDepartment(event) {
    event.preventDefault();
    const name = newDepartment.trim();
    if (!name || name.length > 120 || columns.some((c) => c.department === name)) return;
    setColumns((current) => [...current, { department: name, people: [] }]);
    setNewDepartment('');
  }
  function renameTeam(event) {
    event.preventDefault();
    if (!renaming) return;
    const to = renaming.to.trim();
    if (to && to !== renaming.from) {
      const merge = columns.some((c) => c.department === to);
      if (merge && !window.confirm(`‘${to}’ 부서가 이미 있습니다. ‘${renaming.from}’ 사람들을 ‘${to}’(으)로 합칠까요?`)) return;
      setColumns((current) => renameColumn(current, renaming.from, to));
      setLive(`${renaming.from} → ${to}`);
    }
    setRenaming(null);
  }
  function deleteTeam(column) {
    const n = column.people.length;
    if (n && !window.confirm(`‘${column.department}’ 부서를 삭제할까요? 소속 ${n}명은 ‘${UNASSIGNED}’으로 옮겨집니다. (변경 저장을 눌러야 반영)`)) return;
    setColumns((current) => removeColumn(current, column.department));
    setLive(`${column.department} 부서 삭제`);
  }
  async function save() {
    setBusy(true); setNotice(null);
    try {
      await submit('/api/org/reorder', { moves });
      setOriginal(columns.map((c) => ({ ...c, people: c.people.slice() })));
      setNotice({ text: `${moves.length}명의 변경을 저장했습니다. 부서 이름이 바뀐 사람은 프로필에도 새 이름으로 보입니다.` });
    } catch (e) { setNotice({ text: e.message, error: true }); } finally { setBusy(false); }
  }

  if (error) return <p className="portal-error" role="alert">{error}</p>;
  if (!rows) return <p className="portal-progress" role="status">조직도를 불러오는 중…</p>;
  return <>
    <div className="portal-card il-org-bar">
      <label className="il-search">구성원 검색<input type="search" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="이름, 직위, 부서" /></label>
      <span className="portal-role">재직 {total}명 · {columns.length}개 부서</span>
      {manage && <form className="portal-actions" onSubmit={addDepartment}>
        <label className="il-inline">새 부서<input value={newDepartment} onChange={(e) => setNewDepartment(e.target.value)} maxLength={120} placeholder="부서 이름" /></label>
        <button type="submit" disabled={!newDepartment.trim()}>부서 추가</button></form>}
    </div>
    {manage && <p className="muted il-hint">끌어서 옮기거나, 카드를 선택하고 <kbd>스페이스</kbd> → 방향키 → <kbd>스페이스</kbd>로 옮길 수 있습니다. 터치 화면에서는 카드 아래 ‘부서 이동’을 쓰세요. 부서 이름 옆 ‘이름 변경’ · ‘삭제’도 ‘변경 저장’을 눌러야 반영됩니다.</p>}
    <div role="status" aria-live="polite" className="il-sr">{live}</div>
    {notice && <p className={notice.error ? 'portal-error' : 'portal-success'} role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
    <div className="il-org">
      {columns.map((column) => <section key={column.department} className={`il-org-col${over?.startsWith(`${column.department}:`) ? ' over' : ''}`}
        aria-label={`${column.department} ${column.people.length}명`}
        onDragOver={manage ? (e) => { e.preventDefault(); if (!over?.startsWith(`${column.department}:`)) setOver(`${column.department}:${column.people.length}`); } : undefined}
        onDrop={manage ? (e) => drop(e, column.department, Number(over?.split(':').at(-1) ?? column.people.length)) : undefined}>
        {renaming?.from === column.department
          ? <form className="il-team-edit" onSubmit={renameTeam}>
              <input aria-label={`${column.department} 새 부서 이름`} value={renaming.to} maxLength={120} autoFocus
                onChange={(e) => setRenaming({ ...renaming, to: e.target.value })} onKeyDown={(e) => e.key === 'Escape' && setRenaming(null)} />
              <button type="submit" className="primary" disabled={!renaming.to.trim()}>확인</button>
              <button type="button" onClick={() => setRenaming(null)}>취소</button></form>
          : <h2>{column.department} <span className="badge">{column.people.length}</span>
              {manage && column.department !== UNASSIGNED && <span className="il-team-tools">
                <button type="button" onClick={() => setRenaming({ from: column.department, to: column.department })} aria-label={`${column.department} 부서 이름 바꾸기`}>이름 변경</button>
                <button type="button" className="danger" onClick={() => deleteTeam(column)} aria-label={`${column.department} 부서 삭제`}>삭제</button></span>}</h2>}
        <ul>{column.people.map((person, index) => <li key={person.employee_id}
          className={`${over === `${column.department}:${index}` ? 'drop-here' : ''}`}
          onDragOver={manage ? (e) => { e.preventDefault(); e.stopPropagation(); setOver(`${column.department}:${index}`); } : undefined}
          onDrop={manage ? (e) => { e.stopPropagation(); drop(e, column.department, index); } : undefined}>
          <div ref={(node) => { if (node) cardRefs.current.set(person.employee_id, node); }}
            className={`il-org-card${drag === person.employee_id ? ' dragging' : ''}${grabbed === person.employee_id ? ' grabbed' : ''}${matches(person) ? '' : ' dim'}`}
            tabIndex={manage ? 0 : undefined} draggable={manage}
            aria-roledescription={manage ? '이동 가능한 카드' : undefined}
            aria-label={manage ? `${person.name}, ${person.position ?? ''}. 스페이스로 집어서 방향키로 옮깁니다.` : undefined}
            onKeyDown={(e) => onKey(e, person)}
            onDragStart={manage ? (e) => { e.dataTransfer.setData('text/plain', person.employee_id); e.dataTransfer.effectAllowed = 'move'; setDrag(person.employee_id); } : undefined}
            onBlur={() => grabbed === person.employee_id && setGrabbed(null)}
            onDragEnd={() => { setDrag(null); setOver(null); }}>
            <Avatar person={person} size={40} />
            <span className="il-org-name"><Link href={personHref(person)} draggable={false}>{person.name}</Link>
              <small>{[person.position, person.work_type].filter(Boolean).join(' · ')}</small></span>
            {manage && <select aria-label={`${person.name} 부서 이동`} className="il-move" value={column.department}
              onChange={(e) => place(person.employee_id, e.target.value, Infinity)}>
              {columns.map((c) => <option key={c.department}>{c.department}</option>)}</select>}
          </div></li>)}
          {!column.people.length && <li className="il-org-empty">비어 있음{manage && ' — 여기로 끌어놓으세요'}</li>}
        </ul>
      </section>)}
    </div>
    {manage && moves.length > 0 && <div className="il-savebar" role="region" aria-label="저장하지 않은 변경">
      <span><strong>{moves.length}명</strong> 변경됨 — 저장해야 반영됩니다.</span>
      <button type="button" onClick={() => setColumns(original)} disabled={busy}>되돌리기</button>
      <button type="button" className="primary" onClick={save} disabled={busy}>변경 저장</button></div>}
    {rows.length === 0 && <p className="portal-empty">표시할 구성원이 없습니다.</p>}
  </>;
}
