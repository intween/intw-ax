'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useDisplay } from '../lib/use-display';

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
  { id: 'people-group', label: '인력', items: [['people', '/?view=people', '명부'], ['organization', '/organization', '조직도']] },
  { id: 'performance', label: '실적', items: [['performance', '/?view=performance', '실적']] },
  { id: 'bid-group', label: '제안·입찰', items: [
    ['bids', '/bids', '입찰공고'], ['rfp', '/rfp', '제안서 도구'], ['proposal', '/proposal', '제안서 구성'], ['documents', '/documents', '입찰서류']] },
  { id: 'certificates', label: '증명서 발급', items: [['certificates', '/certificates', '증명서 발급', true]] },
  { id: 'support-group', label: '경영지원', items: [['leave', '/leave', '휴가·연차'], ['expenses', '/expenses', '법인카드']] },
  { id: 'settings-group', label: '설정', items: [['profile', '/?view=profile', '내 프로필'], ['activity', '/activity', '활동 기록'], ['access', '/?view=access', '계정 및 권한', true]] },
];
const inPageViews = ['home', 'people', 'performance', 'profile', 'access'];

function NavMenu({ owner, active, onSection }) {
  const [open, setOpen] = useState(null);
  const root = useRef(null);
  useEffect(() => {
    const close = event => { if (!root.current?.contains(event.target)) setOpen(null); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, []);
  // Owner가 ‘활동 기록’을 숨기면 메뉴에서도 뺀다(표시 설정).
  const hidden = useDisplay().activity ? [] : ['activity'];
  const visible = navGroups.map(group => ({ ...group, items: group.items.filter(([id, , , restricted]) => (!restricted || owner) && !hidden.includes(id)) }))
    .filter(group => group.items.length);
  const link = ([id, url, label]) => <Link key={id} href={url} aria-current={active === id ? 'page' : undefined}
    onNavigate={onSection && inPageViews.includes(id) ? event => { event.preventDefault(); onSection(id); setOpen(null); } : () => setOpen(null)}>{label}</Link>;
  return <nav className="ax-header-nav" aria-label="업무 메뉴" ref={root}
    onKeyDown={event => { if (event.key === 'Escape') setOpen(null); }}>
    {visible.map(group => group.items.length === 1 ? link(group.items[0]) : <div key={group.id} className="ax-nav-group">
      <button type="button" aria-haspopup="true" aria-expanded={open === group.id}
        aria-current={group.items.some(([id]) => id === active) ? 'page' : undefined}
        onClick={() => setOpen(open === group.id ? null : group.id)}>{group.label} <span aria-hidden="true">▾</span></button>
      {open === group.id && <div className="ax-nav-menu">{group.items.map(link)}</div>}
    </div>)}
  </nav>;
}

export default function WorkspaceShell({ role, active, owner = false, onSection, title, description, back = false, signout = false, children }) {
  return <div className="portal">
    <a className="skip" href="#portal-main">본문으로 이동</a>
    <header className="portal-header">
      <Link href="/" className="portal-logo"><img src="/intween-logo.png" alt="" width="38" height="38" />
        <span className="ax-brand"><strong>INTWEEN <em>Atlas</em></strong><small>기획실 업무 허브</small></span></Link>
      {active && <NavMenu owner={owner} active={active} onSection={onSection} />}
      <div className="portal-actions">{role && <span className="portal-role">{role}</span>}
        {signout && <form method="post" action="/auth/logout"><button>로그아웃</button></form>}
      </div>
    </header>
    <main id="portal-main" className="portal-main">
      {back && <BackLink />}
      {title && <div className="portal-intro"><h1>{title}</h1>{description && <p className="muted">{description}</p>}</div>}
      {children}
    </main>
  </div>;
}
