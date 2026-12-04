'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import Avatar from '../../components/people/Avatar';
import { api } from '../../components/portal-ui';
import { filterPeople, optionsOf } from '../../lib/people.mjs';

const empty = { q: '', department: '', position: '', status: '재직', workType: '' };

/** 구성원 목록: 검색 + 부서·직위·재직·근무형태 필터. 카드/표 전환. preview 는 화면 점검용 가짜 데이터. */
export default function PeopleDirectory({ manage, preview }) {
  const [rows, setRows] = useState(preview ?? null);
  const [error, setError] = useState('');
  const [filters, setFilters] = useState(() => ({ ...empty, q: typeof window === 'undefined' ? '' : new URLSearchParams(window.location.search).get('q') || '' }));
  const [view, setView] = useState('cards');
  useEffect(() => {
    if (preview) return;
    api('/api/people').then((d) => setRows(d.rows)).catch((e) => setError(e.message));
  }, [preview]);
  const set = (key) => (event) => setFilters((current) => ({ ...current, [key]: event.target.value }));
  const shown = useMemo(() => filterPeople(rows ?? [], filters), [rows, filters]);
  const hasLeft = (rows ?? []).some((row) => row.employment_status === '퇴사');

  if (error) return <p className="portal-error" role="alert">{error}</p>;
  if (!rows) return <p className="portal-progress" role="status">구성원을 불러오는 중…</p>;
  return <>
    <form className="portal-card il-filter" role="search" onSubmit={(event) => event.preventDefault()}>
      <label className="il-search">이름·부서·이메일 검색
        <input type="search" value={filters.q} onChange={set('q')} placeholder="예: 김, 기획실, 매니저" /></label>
      <div className="il-filter-row">
        <label>부서<select value={filters.department} onChange={set('department')}><option value="">전체</option>{optionsOf(rows, 'department').map((v) => <option key={v}>{v}</option>)}</select></label>
        <label>직위<select value={filters.position} onChange={set('position')}><option value="">전체</option>{optionsOf(rows, 'position').map((v) => <option key={v}>{v}</option>)}</select></label>
        {hasLeft && <label>재직 상태<select value={filters.status} onChange={set('status')}><option value="">전체</option><option>재직</option><option>퇴사</option></select></label>}
        <label>근무형태<select value={filters.workType} onChange={set('workType')}><option value="">전체</option><option>상근</option><option>비상근</option></select></label>
        <button type="button" onClick={() => setFilters(empty)}>초기화</button>
      </div>
    </form>
    <div className="portal-heading">
      <p className="muted" role="status"><strong>{shown.length}명</strong>{shown.length !== rows.length ? ` / 전체 ${rows.length}명` : ''}</p>
      <div className="il-seg" role="group" aria-label="보기 방식">
        <button type="button" aria-pressed={view === 'cards'} onClick={() => setView('cards')}>카드</button>
        <button type="button" aria-pressed={view === 'table'} onClick={() => setView('table')}>표</button>
      </div>
    </div>
    {!shown.length ? <p className="portal-empty">조건에 맞는 구성원이 없습니다.</p> : view === 'cards'
      ? <ul className="il-people-grid">{shown.map((p) => <li key={p.employee_id}>
        <Link href={`/people/${encodeURIComponent(p.employee_id)}`} className="il-person">
          <Avatar person={p} size={64} />
          <span className="il-person-main"><strong>{p.name}</strong>
            <span>{[p.position, p.department].filter(Boolean).join(' · ') || '소속 미지정'}</span>
            <small>{p.email ?? ''}</small></span>
          <span className="il-person-tags"><span className="badge">{p.work_type}</span>{p.employment_status === '퇴사' && <span className="badge warn">퇴사</span>}</span>
        </Link></li>)}</ul>
      : <div className="portal-card table-wrap"><table>
        <thead><tr><th scope="col">이름</th><th scope="col">부서</th><th scope="col">직위</th><th scope="col">근무형태</th><th scope="col">이메일</th><th scope="col">연락처</th></tr></thead>
        <tbody>{shown.map((p) => <tr key={p.employee_id}>
          <td><Link href={`/people/${encodeURIComponent(p.employee_id)}`}>{p.name}</Link>{p.employment_status === '퇴사' && <> <span className="badge warn">퇴사</span></>}</td>
          <td>{p.department ?? '—'}</td><td>{p.position ?? '—'}</td><td>{p.work_type}</td><td>{p.email ?? '—'}</td><td>{p.phone ?? '—'}</td></tr>)}</tbody>
      </table></div>}
    {manage && <p className="muted">기획실·인사팀·Owner는 퇴사자도 볼 수 있고, <Link href="/admin/people">관리자 › 인력 데이터</Link>에서 엑셀로 일괄 수정할 수 있습니다.</p>}
  </>;
}
