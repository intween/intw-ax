'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Icon } from './icons';

// [주소, 이름, 아이콘, Owner 전용]
export const adminItems = [
  ['/admin', '관리자 홈', 'home', false],
  ['/admin/people', '인력 데이터', 'people', false],
  ['/admin/performance', '실적 데이터', 'chart', false],
  ['/admin/cards', '출입번호', 'key', false],
  ['/admin/feedback', '의견함', 'inbox', false],
  ['/admin/access', '계정·권한', 'key', true],
  ['/admin/activity', '활동 기록', 'clock', true],
  ['/admin/display', '화면 설정', 'settings', true],
  ['/admin/keys', '연동 키', 'link', true],
];

export default function AdminNav({ owner }) {
  const path = usePathname();
  return <nav className="il-admin-nav" aria-label="관리자 메뉴">
    <strong className="il-admin-title">관리자</strong>
    {adminItems.filter(([, , , ownerOnly]) => owner || !ownerOnly).map(([href, label, icon]) =>
      <Link key={href} href={href} aria-current={(href === '/admin' ? path === href : path.startsWith(href)) ? 'page' : undefined}>
        <Icon name={icon} />{label}</Link>)}
  </nav>;
}
