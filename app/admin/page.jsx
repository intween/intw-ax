import Link from 'next/link';
import { IconBox } from '../../components/Icon';
import { portalSession } from '../../lib/session';

export const metadata = { title: '관리자 홈' };

// [주소, 이름, 설명, 아이콘, Owner 전용]
const cards = [
  ['/admin/people', '인력 데이터', '통합명부를 엑셀로 한꺼번에 갱신하고, 한 사람씩 수정합니다.', 'people', false],
  ['/admin/performance', '실적 데이터', '실적 엑셀을 가져오고 비어 있거나 겹치는 항목을 점검합니다.', 'chart', false],
  ['/admin/cards', '출입번호', '4자리 출입번호를 추가·수정하고 구성원에게 연결합니다.', 'key', false],
  ['/admin/feedback', '의견함', '직원이 보낸 의견·긴급 요청과 자동 수정안(PR)을 한곳에서 봅니다.', 'inbox', false],
  ['/people/org', '조직도 편집', '끌어서 부서를 옮기고 순서를 바꿉니다.', 'org', false],
  ['/certificates', '증명서 발급', '재직·경력증명서 발급과 메일 발송, 양식 관리.', 'shield', false],
  ['/rfp?tool=plan', '예시 문서·서식', '제안서 도구의 ‘예시 문서’에서 샘플을 올리고 지웁니다.', 'folder', false],
  ['/admin/access', '계정·권한', '로그인한 사람의 권한(Owner·기획실/인사팀·직원)을 바꿉니다.', 'key', true],
  ['/admin/activity', '활동 기록', '누가 언제 무엇을 내려받고 발급했는지 확인합니다.', 'clock', true],
  ['/admin/display', '화면 설정', '증명서 이력·활동 기록을 화면에서 보이거나 숨깁니다.', 'settings', true],
  ['/admin/keys', '연동 키', '긴급 의견 자동 개선에 쓰는 Anthropic·GitHub 키를 숨김 저장합니다.', 'link', true],
];

export default async function AdminHome() {
  const { role } = await portalSession({ readOnly: true });
  const owner = role === 'owner';
  return <>
    <div className="portal-intro"><h1>관리자</h1>
      <p className="muted">{owner ? 'Owner' : '기획실·인사팀'} 권한으로 들어왔습니다. 일반 직원에게는 이 메뉴가 보이지 않습니다.</p></div>
    <div className="ax-grid">{cards.filter(([, , , , ownerOnly]) => owner || !ownerOnly).map(([href, label, description, icon]) =>
      <Link className="ax-tile" href={href} key={href}><IconBox name={icon} /><strong>{label}</strong><span>{description}</span></Link>)}</div>
  </>;
}
