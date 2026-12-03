'use client';

import { useState } from 'react';

export default function OrganizationTree({ people }) {
  const [filter, setFilter] = useState('');
  const [open, setOpen] = useState({});
  const needle = filter.trim().toLocaleLowerCase('ko');
  const matched = people.filter(({ name, department, position }) =>
    [name, department, position].some(value => value?.toLocaleLowerCase('ko').includes(needle)));
  const groups = Map.groupBy(matched, row => row.department?.trim() || '부서 미지정');
  const teams = [...groups.keys()].sort((a, b) => a.localeCompare(b, 'ko'));
  const expanded = team => open[team] ?? Boolean(needle);

  return <section className="portal-card ax-org">
    <div className="portal-heading">
      <label>구성원 검색<input type="search" placeholder="이름, 직위, 부서" value={filter}
        onChange={event => { setFilter(event.target.value); setOpen({}); }} /></label>
      <div className="portal-actions">
        <button type="button" onClick={() => setOpen(Object.fromEntries(teams.map(team => [team, true])))}>모두 펼치기</button>
        <button type="button" onClick={() => setOpen(Object.fromEntries(teams.map(team => [team, false])))}>모두 접기</button>
      </div>
    </div>
    <h2>인트윈 <span className="portal-role">{matched.length}명</span></h2>
    {teams.length ? <ul className="ax-org-teams">
      {teams.map((team, index) => <li key={team}>
        <button type="button" aria-expanded={expanded(team)} aria-controls={`team-${index}`}
          onClick={() => setOpen(current => ({ ...current, [team]: !expanded(team) }))}>
          <span aria-hidden="true">{expanded(team) ? '▾' : '▸'}</span> {team}
          <small>{groups.get(team).length}명</small>
        </button>
        <ul id={`team-${index}`} hidden={!expanded(team)}>
          {groups.get(team).sort((a, b) => a.name.localeCompare(b.name, 'ko')).map(person =>
            <li key={person.employee_id}><strong>{person.name}</strong> <span>{[person.position, person.work_type].filter(Boolean).join(' · ')}</span></li>)}
        </ul>
      </li>)}
    </ul> : <p className="portal-empty">표시할 재직 인력이 없습니다.</p>}
  </section>;
}
