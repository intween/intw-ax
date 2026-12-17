'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import Feedback from './Feedback';

export function useWorkspaceSection(key, fallback, initial = fallback) {
  const read = () => new URLSearchParams(window.location.search).get(key) || fallback;
  const [section, setSection] = useState(initial);
  useEffect(() => {
    const sync = () => setSection(read());
    sync();
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, [key, fallback]);

  function select(next) {
    if (read() === next) return;
    const url = new URL(window.location.href);
    if (next === fallback) url.searchParams.delete(key);
    else url.searchParams.set(key, next);
    window.history.pushState({ axStep: true }, '', url);
    setSection(next);
  }
  return [section, select];
}

export function BackLink() {
  return <Link href="/" className="ax-back" onClick={(event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const previous = window.navigation?.canGoBack && window.navigation.entries().find(
      (entry) => entry.index === window.navigation.currentEntry.index - 1);
    if ((previous?.url && new URL(previous.url).origin === window.location.origin) ||
      (window.history.state?.axStep && window.history.length > 1)) {
      event.preventDefault();
      window.history.back();
    }
  }}>← 뒤로</Link>;
}

// 상단 메뉴는 업무 흐름별로 묶는다. [id, 주소, 이름, 제한(owner)] — 한 항목뿐인 묶음은 바로 이동한다.
export const navGroups = [
  { id: 'home', label: '홈', items: [['home', '/', '홈']] },
  { id: 'people-group', label: '인력', items: [['people', '/people', '구성원'], ['organization', '/people/org', '조직도']] },
  { id: 'performance', label: '실적', items: [['performance', '/performance', '실적']] },
  { id: 'bid-group', label: '제안·입찰', items: [
    ['bids', '/bids', '입찰공고'], ['rfp', '/rfp', '제안서 도구'], ['proposal', '/proposal', '제안서 구성'], ['documents', '/documents', '입찰서류']] },
  { id: 'output', label: '문서 출력', items: [['output', '/output', '문서 출력']] },
  { id: 'support-group', label: '경영지원', items: [['leave', '/leave', '휴가·연차'], ['expenses', '/expenses', '법인카드']] },
];
// 메뉴에서 같은 묶음으로 표시할 다른 화면(증명서 발급은 문서 출력 허브의 하위 화면).
const alsoActive = { certificates: 'output' };

function NavMenu({ active }) {
  const [open, setOpen] = useState(null);
  const [mobile, setMobile] = useState(false);
  const root = useRef(null);
  useEffect(() => {
    const close = event => { if (!root.current?.contains(event.target)) setOpen(null); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, []);
  const current = alsoActive[active] ?? active;
  const link = ([id, url, label]) => <Link key={id} href={url} aria-current={current === id ? 'page' : undefined}
    onNavigate={() => { setOpen(null); setMobile(false); }}>{label}</Link>;
  return <>
    <button type="button" className="il-menu-toggle" aria-expanded={mobile} aria-controls="il-nav"
      onClick={() => setMobile(value => !value)}>{mobile ? '닫기' : '메뉴'}</button>
    <nav id="il-nav" className={`ax-header-nav${mobile ? ' open' : ''}`} aria-label="업무 메뉴" ref={root}
      onKeyDown={event => { if (event.key === 'Escape') setOpen(null); }}>
      {navGroups.map(group => group.items.length === 1 ? link(group.items[0]) : <div key={group.id} className="ax-nav-group">
        <button type="button" aria-haspopup="true" aria-expanded={open === group.id}
          aria-current={group.items.some(([id]) => id === current) ? 'page' : undefined}
          onClick={() => setOpen(open === group.id ? null : group.id)}>{group.label} <span aria-hidden="true">▾</span></button>
        {open === group.id && <div className="ax-nav-menu">{group.items.map(link)}</div>}
      </div>)}
    </nav>
  </>;
}

/**
 * 모든 업무 화면의 공통 틀(상단 메뉴·제목·본문). 푸터는 app/layout.jsx 에서 모든 페이지에 붙는다.
 * manage: Owner 또는 기획실/인사팀(editor_all)이면 '관리자' 버튼이 보인다. 옛 화면 호환으로 owner 만 줘도 보인다.
 */
export default function WorkspaceShell({ role, active, owner = false, manage = false, title, description, back = false, signout = false, children }) {
  return <div className="portal">
    <a className="skip" href="#portal-main">본문으로 이동</a>
    <header className="portal-header">
      <Link href="/" className="portal-logo" aria-label="INTLAS 홈"><img src="/intween-logo.png" alt="INTWEEN" width="48" height="46" />
        <span className="ax-brand"><strong>INTLAS</strong><small>INTWEEN 업무 허브</small></span></Link>
      {active && <NavMenu active={active} />}
      <div className="portal-actions">
        {role && <span className="portal-role">{role}</span>}
        {active && <Link href="/me" className="il-admin-link">내 프로필</Link>}
        {(owner || manage) && <Link href="/admin" className="il-admin-link">관리자</Link>}
        {signout && <form method="post" action="/auth/logout"><button>로그아웃</button></form>}
      </div>
    </header>
    <main id="portal-main" className="portal-main">
      {back && <BackLink />}
      {title && <div className="portal-intro"><h1>{title}</h1>{description && <p className="muted">{description}</p>}</div>}
      {children}
    </main>
    {active && <Feedback />}
  </div>;
}
