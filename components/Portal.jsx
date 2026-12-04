'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import WorkspaceShell from './WorkspaceShell';
import { IconBox } from './Icon';
import { api, Feedback, roleLabels, useActivity } from './portal-ui';
import { PeopleCharts, PerformanceCharts } from './ChartCards';

// 홈 화면의 바로가기. [주소, 이름, 설명, 아이콘, 권한(null=모두 · manage=관리자), 묶음]
const shortcuts = [
  ['/people', '구성원', '이름·부서로 찾고, 눌러서 전체 프로필을 봅니다.', 'people', null, '사람'],
  ['/people/org', '조직도', '부서별 구성원을 한눈에 보고, 끌어서 옮깁니다.', 'org', null, '사람'],
  ['/me', '내 프로필', '내 연락처·학력·사진을 직접 고칩니다.', 'user', null, '사람'],
  ['/output', '문서 출력', '증명서·명부·실적 엑셀·제안서 서식 결과를 한곳에서.', 'download', null, '문서'],
  ['/performance', '수행실적', '실적을 검색하고 증빙 발급 상태를 확인합니다.', 'chart', null, '업무'],
  ['/bids', '입찰공고', '나라장터 공고를 보고 참가 준비까지 이어갑니다.', 'bid', null, '업무'],
  ['/rfp', '제안서 도구', '제안요청서를 읽고 서식을 인력·실적으로 채웁니다.', 'doc', null, '업무'],
  ['/proposal', '제안서 구성', '요건에서 슬라이드 구성과 PPT 초안을 만듭니다.', 'table', null, '업무'],
  ['/documents', '입찰서류', '행정서류 유효기간을 확인합니다.', 'shield', null, '업무'],
  ['/leave', '휴가·연차', '보상휴가 잔여와 소멸 임박을 확인합니다.', 'calendar', null, '경영지원'],
  ['/expenses', '법인카드', '영수증을 찍어 용도를 기록합니다.', 'card', null, '경영지원'],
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

export default function Portal({ authError, initialSession }) {
  const [session, setSession] = useState(initialSession);
  const status = useActivity();
  const { run } = status;
  const refresh = useCallback(() => run('세션 확인 중', async () => setSession(await api('/api/portal'))), [run]);
  const active = Object.hasOwn(roleLabels, session?.role);
  const manage = Boolean(session?.manage) || session?.role === 'owner';
  const groups = [...new Set(shortcuts.map((item) => item[5]))];

  return <WorkspaceShell active={active ? 'home' : null} manage={manage}
    role={active ? roleLabels[session.role] : null} signout={session && session.role !== 'signed_out'}>
    <Feedback {...status} />
    {authError && <p className="portal-error" role="alert">{authError}</p>}
    {active ? <>
      <section className="ax-hero">
        <h1>인트윈의 모든 업무,<br /><em>INTLAS</em> 한곳에서</h1>
        <p>사람 찾기부터 증명서·제안서 서식 출력까지, 필요한 것을 바로 찾으세요.</p>
        <div className="portal-actions">
          <Link className="primary big" href="/people">구성원 찾기</Link>
          <Link className="primary big il-ghost" href="/output">문서 출력하기</Link>
        </div>
      </section>
      <Dashboard manage={session.manage} />
      {groups.map((group) => <section key={group}><h2 className="ax-section-title">{group}</h2>
        <div className="ax-grid">{shortcuts.filter((item) => item[5] === group).map(([href, label, description, icon]) =>
          <Link className="ax-tile" href={href} key={href}><IconBox name={icon} /><strong>{label}</strong><span>{description}</span></Link>)}
        </div></section>)}
    </> : session && <section className="portal-card portal-signin">
      <h1>{session.role === 'pending' ? '관리자 승인 대기' : session.role === 'unverified' ? '이메일 확인이 필요합니다' : 'INTLAS'}</h1>
      {session.role === 'pending' && <><p>Owner가 요청을 승인하면 업무 메뉴에 접근할 수 있습니다.</p><button onClick={refresh} disabled={Boolean(status.busy)}>승인 상태 확인</button></>}
      {session.role === 'unverified' && <p>이메일 확인을 마친 Google 계정으로 다시 로그인해 주세요.</p>}
      {session.role === 'signed_out' && <>
        <p>INTWEEN 업무 허브입니다. 회사 Google 계정으로 로그인하세요.</p>
        <form method="post" action="/auth/google"><button className="primary big">Google로 계속</button></form>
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
