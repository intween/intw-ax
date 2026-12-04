'use client';

import Link from 'next/link';
import { IconBox } from '../../components/Icon';

// 문서 출력 허브: 큰 버튼 하나로 해당 화면(또는 바로 내려받기)으로 간다.
// [주소, 이름, 설명, 아이콘, 관리자 전용, 내려받기 링크 여부, 표시할 파일 형식]
const groups = [
  ['증명서', [
    ['/certificates', '재직증명서', '명부에서 사람을 골라 HWPX·PDF로 발급하고 메일로 보낼 수 있습니다.', 'shield', true, false, 'HWPX · PDF'],
    ['/certificates', '경력증명서', '재직 기간을 반영한 경력증명서를 발급합니다.', 'doc', true, false, 'HWPX · PDF'],
  ]],
  ['엑셀 명부·실적', [
    ['/api/workbooks/people', '인력 명부 엑셀', '내가 볼 수 있는 범위의 명부를 내려받습니다.', 'table', false, true, 'XLSX'],
    ['/api/workbooks/performance', '수행실적 엑셀', '내가 볼 수 있는 범위의 실적을 내려받습니다.', 'chart', false, true, 'XLSX'],
  ]],
  ['제안서', [
    ['/rfp?tool=fill', '제안서 서식 결과', 'HWP·HWPX 서식을 인력·실적으로 채워 내려받습니다.', 'doc', false, false, 'HWPX'],
    ['/rfp?tool=plan', '세부계획안', '세부계획안 서식에 내용을 반영합니다.', 'bid', false, false, 'HWPX'],
    ['/proposal', '제안서 PPT 초안', '요건에서 슬라이드 구성을 만들어 내려받습니다.', 'table', false, false, 'PPTX'],
  ]],
  ['이어서 하기', [
    ['/rfp?tool=works', '작업함', '이전에 저장한 제안요청서·서식·세부계획안을 팀과 함께 이어 씁니다.', 'folder', false, false, '팀 공유'],
    ['/activity', '내 활동 기록', '내가 최근에 내려받고 발급한 파일 목록입니다.', 'clock', false, false, '기록'],
  ]],
];

export default function OutputHub({ manage }) {
  return <>{groups.map(([title, items]) => <section key={title}>
    <h2 className="ax-section-title">{title}</h2>
    <div className="ax-grid">{items.map(([href, label, description, icon, managerOnly, download, format]) => {
      const locked = managerOnly && !manage;
      const body = <><IconBox name={icon} /><strong>{label}</strong><span>{locked ? '인사팀·기획실만 발급할 수 있습니다. 필요하면 요청해 주세요.' : description}</span>
        <em className="il-format">{locked ? '권한 필요' : format}</em></>;
      return locked ? <div className="ax-tile il-locked" key={label} aria-disabled="true">{body}</div>
        : download ? <a className="ax-tile" key={label} href={href} download>{body}</a>
          : <Link className="ax-tile" key={label} href={href}>{body}</Link>;
    })}</div></section>)}</>;
}
