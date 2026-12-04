'use client';

import { useCallback, useEffect } from 'react';
import { api, Feedback, submit, useActivity } from './portal-ui';

export default function AccountProfile() {
  const status = useActivity();
  const [session, setSession] = useState(null);
  const { run } = status;
  const load = useCallback(() => run('프로필 불러오는 중', async () => setSession(await api('/api/portal'))), [run]);
  useEffect(() => { load(); }, [load]);
  function save(event) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    status.run('프로필 저장 중', async () => {
      await submit('/api/portal', fields);
      status.setMessage({ text: '프로필을 저장했습니다.' });
    });
  }
  return <section className="portal-card">
    <h2>내 프로필</h2>
    <p className="muted">업무에 사용할 이름과 부서를 입력하세요.</p>
    <Feedback {...status} />
    {session ? <form className="portal-form" onSubmit={save}>
      <label>확인된 이메일<input readOnly value={session.email} /></label>
      <label>이름<input name="display_name" maxLength={120} defaultValue={session.profile.display_name ?? ''} placeholder={session.suggestion?.name ?? ''} /></label>
      <label>부서<input name="department" maxLength={120} defaultValue={session.profile.department ?? ''} placeholder={session.suggestion?.department ?? ''} /></label>
      <div className="portal-actions"><button className="primary" disabled={Boolean(status.busy)}>프로필 저장</button></div>
    </form> : !status.busy && <button onClick={load}>다시 불러오기</button>}
  </section>;
}

