'use client';

import { useEffect, useMemo, useState } from 'react';

export function Help({ label, children }) {
  return <details className="cert-help">
    <summary aria-label={`${label} 도움말`}>?</summary>
    <div>{children}</div>
  </details>;
}

export async function callJson(url, options) {
  const response = await fetch(url, { cache: 'no-store', ...options });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || '요청을 처리하지 못했습니다.');
  return data;
}

/** 발급 요청. 성공하면 { blob, fileName, warnings }. 실패하면 서버가 준 한국어 메시지로 throw. */
export async function requestCertificates(payload) {
  const response = await fetch('/api/certificates/generate', { method: 'POST', cache: 'no-store',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || '증명서를 만들지 못했습니다.');
  }
  const disposition = response.headers.get('Content-Disposition') || '';
  const match = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
  let warnings = [];
  try { warnings = JSON.parse(decodeURIComponent(response.headers.get('X-Certificate-Warnings') || '[]')); } catch {}
  return { blob: await response.blob(), fileName: match ? decodeURIComponent(match[1]) : '증명서', warnings };
}

export function saveBlob(blob, fileName) {
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = fileName; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function useRoster() {
  const [state, setState] = useState({ people: null, today: '', error: null });
  useEffect(() => {
    const controller = new AbortController();
    callJson('/api/certificates/people', { signal: controller.signal })
      .then(data => setState({ people: data.people, today: data.today, error: null }))
      .catch(error => { if (!controller.signal.aborted) setState({ people: null, today: '', error: error.message }); });
    return () => controller.abort();
  }, []);
  return state;
}

/** 명부 검색 + 부서별(조직도) 체크박스 선택. */
export function PeoplePicker({ people, selected, setSelected, max = 30, statusFilter = 'all' }) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState({});
  const [status, setStatus] = useState(statusFilter);
  const needle = query.trim().toLocaleLowerCase('ko');
  const visible = useMemo(() => people.filter(p =>
    (status === 'all' || p.employment_status === status) &&
    [p.name, p.department, p.position, p.email].some(v => v?.toLocaleLowerCase('ko').includes(needle))), [people, status, needle]);
  const groups = useMemo(() => Map.groupBy(visible, p => p.department?.trim() || '부서 미지정'), [visible]);
  const teams = [...groups.keys()].sort((a, b) => a.localeCompare(b, 'ko'));
  const chosen = new Set(selected);
  const expanded = team => open[team] ?? Boolean(needle);
  function toggle(ids, on) {
    const next = new Set(selected);
    for (const id of ids) { if (on) next.add(id); else next.delete(id); }
    if (next.size > max) return;
    setSelected([...next]);
  }
  return <fieldset className="cert-picker">
    <legend>대상 선택 · {selected.length}명</legend>
    <div className="cert-row">
      <input type="search" aria-label="명부 검색" placeholder="이름, 부서, 직위, 이메일 검색" value={query} onChange={e => { setQuery(e.target.value); setOpen({}); }} />
      <select aria-label="재직 상태" value={status} onChange={e => setStatus(e.target.value)}>
        <option value="all">재직·퇴사 모두</option><option value="재직">재직</option><option value="퇴사">퇴사</option>
      </select>
      {selected.length > 0 && <button type="button" onClick={() => setSelected([])}>선택 해제</button>}
    </div>
    {selected.length >= max && <p className="muted">한 번에 최대 {max}명까지 선택할 수 있습니다.</p>}
    {teams.length ? <ul className="cert-teams">{teams.map((team, i) => {
      const rows = groups.get(team), all = rows.every(p => chosen.has(p.employee_id));
      return <li key={team}>
        <div className="cert-team">
          <button type="button" aria-expanded={expanded(team)} onClick={() => setOpen(c => ({ ...c, [team]: !expanded(team) }))}>
            <span aria-hidden="true">{expanded(team) ? '▾' : '▸'}</span> {team} <small>{rows.length}명</small></button>
          <label><input type="checkbox" checked={all} onChange={e => toggle(rows.map(p => p.employee_id), e.target.checked)} /> 부서 전체</label>
        </div>
        <ul hidden={!expanded(team)} id={`cert-team-${i}`}>{rows.map(p => <li key={p.employee_id}>
          <label><input type="checkbox" checked={chosen.has(p.employee_id)} onChange={e => toggle([p.employee_id], e.target.checked)} />
            <strong>{p.name}</strong> <span className="muted">{[p.position, p.employment_status].filter(Boolean).join(' · ')}</span></label>
        </li>)}</ul>
      </li>;
    })}</ul> : <p className="portal-empty">조건에 맞는 인력이 없습니다.</p>}
  </fieldset>;
}

/** 선택한 사람별로 명부에 없는 값(생년월일·성별·주소 등)을 직접 입력한다. 입력값은 이 화면과 요청에서만 쓰이고 저장되지 않는다. */
export function PersonFields({ person, kind, value, set }) {
  const patch = (key, v) => set({ ...value, [key]: v });
  const need = (key, roster) => !(value[key] || roster);
  const hiredMissing = need('joinDate', person.hired_on), leftMissing = kind === 'career' && person.employment_status === '퇴사' && need('leaveDate', person.left_on);
  return <div className="cert-person">
    <h3>{person.name} <span className="muted">{[person.department, person.position, person.employment_status].filter(Boolean).join(' · ')}</span></h3>
    <div className="cert-grid">
      <label>입사일{hiredMissing && <b className="cert-need"> · 필수</b>}
        <input value={value.joinDate ?? ''} placeholder={person.hired_on || 'YYYY-MM-DD'} aria-invalid={hiredMissing} onChange={e => patch('joinDate', e.target.value)} /></label>
      {kind === 'career' && <label>퇴사일{leftMissing && <b className="cert-need"> · 필수</b>}
        <input value={value.leaveDate ?? ''} placeholder={person.left_on || (person.employment_status === '재직' ? '재직 중이면 비움' : 'YYYY-MM-DD')} aria-invalid={leftMissing} onChange={e => patch('leaveDate', e.target.value)} /></label>}
      <label>생년월일 <small className="muted">(주민번호 앞자리용)</small>
        <input value={value.birthDate ?? ''} placeholder="YYYY-MM-DD 또는 YYMMDD" onChange={e => patch('birthDate', e.target.value)} /></label>
      <label>성별
        <select value={value.gender ?? ''} onChange={e => patch('gender', e.target.value)}><option value="">선택 안 함</option><option>남</option><option>여</option></select></label>
      <label className="cert-wide">주소 <input value={value.address ?? ''} maxLength={200} onChange={e => patch('address', e.target.value)} /></label>
      <label>부서 <input value={value.dept ?? ''} placeholder={person.department || ''} maxLength={120} onChange={e => patch('dept', e.target.value)} /></label>
      <label>직위 <input value={value.title ?? ''} placeholder={person.position || ''} maxLength={120} onChange={e => patch('title', e.target.value)} /></label>
      {kind === 'career' && <label className="cert-wide">담당업무 <input value={value.duty ?? ''} maxLength={300} onChange={e => patch('duty', e.target.value)} /></label>}
    </div>
  </div>;
}

export const toPayloadPerson = (id, v = {}) => ({ id, ...Object.fromEntries(Object.entries(v).filter(([, x]) => x !== '' && x != null)) });
