'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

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

const links = [
  ['home', '/', '홈'],
  ['people', '/?view=people', '명부'],
  ['performance', '/?view=performance', '실적'],
  ['organization', '/organization', '조직도'],
  ['rfp', '/rfp', '제안서 도구'],
  ['mail', '/certificates', '증명서 발급', true],
  ['profile', '/?view=profile', '프로필'],
  ['access', '/?view=access', '설정', true],
];

export default function WorkspaceShell({ role, active, owner = false, onSection, title, description, back = false, signout = false, children }) {
  return <div className="portal">
    <a className="skip" href="#portal-main">본문으로 이동</a>
    <header className="portal-header">
      <Link href="/" className="portal-logo"><img src="/intween-logo.png" alt="" width="38" height="38" />
        <span className="ax-brand"><strong>INTWEEN <em>Atlas</em></strong><small>기획실 업무 허브</small></span></Link>
      {active && <nav className="ax-header-nav" aria-label="업무 메뉴">
        {links.filter(([, , , restricted]) => !restricted || owner).map(([id, url, label]) =>
          <Link key={id} href={url} aria-current={active === id ? 'page' : undefined}
            onNavigate={onSection && !['organization', 'rfp', 'mail'].includes(id) ? event => {
              event.preventDefault();
              onSection(id);
            } : undefined}>{label}</Link>)}
      </nav>}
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
