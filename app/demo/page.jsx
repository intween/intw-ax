import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import WorkspaceShell from '../../components/WorkspaceShell';

export const dynamic = 'force-dynamic';

export default async function Demo() {
  if ((await cookies()).get('ax-demo')?.value !== 'sample') redirect('/');
  return <WorkspaceShell title="제안 업무 데모" role="데모" back>
    <section className="portal-card">
      <h2>합성 통합명부</h2>
      <p className="muted">예시 인력으로 화면을 둘러볼 수 있습니다. 이 공간의 데이터는 모두 가상입니다.</p>
      <div className="table-wrap"><table>
        <thead><tr><th>관리번호</th><th>이름</th><th>부서</th><th>가상 이메일</th><th>근무형태</th><th>상태</th></tr></thead>
        <tbody><tr><td>DEMO-001</td><td>김인트</td><td>기획실</td><td>test001@intw.co.kr</td><td>상근</td><td>재직</td></tr></tbody>
      </table></div>
    </section>
  </WorkspaceShell>;
}
