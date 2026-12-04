'use client';

import Link from 'next/link';
import { DataCheck, PeopleCharts } from '../../../components/ChartCards';
import Records from '../../../components/Records';

export default function AdminPeople({ session }) {
  return <>
    <div className="portal-intro"><h1>인력 데이터</h1>
      <p className="muted">통합명부를 엑셀로 갱신하거나 한 줄씩 고칩니다. 학력·경력·사진까지 포함한 한 사람의 전체 수정은 <Link href="/people">구성원</Link>에서 이름을 눌러 열어 하세요.</p></div>
    <PeopleCharts />
    <DataCheck kind="people" />
    <Records kind="people" session={session} importable />
  </>;
}
