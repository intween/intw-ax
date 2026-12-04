'use client';

import { useCallback, useEffect, useState } from 'react';
import { useWorkspaceSection } from '../WorkspaceShell';
import { api, Feedback, Paging, roleLabels, submit, useActivity } from '../portal-ui';

const roleGroups = [
  ['owner', 'Owner', '전체 자료와 계정 권한을 관리하고 증명서 메일을 발송합니다.'],
  ['editor', 'Editor', '사내 계정 기본 권한은 본인 자료입니다. Owner가 전체 열람을 부여하면 자료 전체를 관리할 수 있습니다.'],
  ['member', 'Member', '확인된 이메일과 연결된 본인 명부·실적만 볼 수 있습니다.'],
  ['pending', 'Guest', '승인 대기 상태입니다. 업무 자료 접근은 승인 후 열립니다.'],
];

export default function AccessPanel({ session }) {
  const status = useActivity();
  const [current, selectGroup] = useWorkspaceSection('role', 'owner');
  const group = roleGroups.some(([id]) => id === current) ? current : 'owner';
  const [result, setResult] = useState(null);
  const [changes, setChanges] = useState({});
  const { run, busy, setMessage } = status;
  const refresh = useCallback(async page => {
    setResult({ ...await api(`/api/access?group=${group}&page=${page}`), group, page });
  }, [group]);

  useEffect(() => { run('역할별 계정 불러오는 중', () => refresh(0)); }, [run, refresh]);

  function decide(record, decision) {
    run('접근 권한 저장 중', async () => {
      await submit('/api/access', { email: record.email, decision });
      setChanges({});
      await refresh(0);
      setMessage({ text: '접근 권한을 변경했습니다.' });
    });
  }

  return <section className="portal-card">
    <h2>설정 · 계정 및 권한</h2>
    <div className="ax-role-grid" aria-label="권한별 설명과 계정 목록">
      {roleGroups.map(([id, label, description]) => <button className="ax-tile" type="button" key={id}
        disabled={Boolean(busy)} aria-pressed={group === id} onClick={() => { setChanges({}); selectGroup(id); }}>
        <strong>{label}</strong><span>{description}</span>
      </button>)}
    </div>
    <Feedback {...status} />
    {result?.group === group && <>
      <h3>{roleGroups.find(([id]) => id === group)[1]} 계정 · {Number(result.rows[0]?.total ?? 0)}개</h3>
      {result.rows.length ? <div className="table-wrap"><table>
        <thead><tr><th scope="col">계정</th><th scope="col">현재 권한</th><th scope="col">새 권한</th></tr></thead>
        <tbody>{result.rows.map(row => {
          const label = roleLabels[row.account_role] ?? 'Guest · 승인 대기';
          const chosen = changes[row.email] ?? row.account_role;
          return <tr key={row.email}>
            <td>{row.display_name && <strong>{row.display_name}<br /></strong>}{row.email}
              {!row.registered && <small><br />첫 로그인 전</small>}</td>
            <td>{label}</td>
            <td>{row.email === session.email ? <span className="muted">현재 로그인 계정</span> :
              <div className="portal-actions">
                <select aria-label={`${row.email} 새 권한`} value={chosen} disabled={Boolean(busy)}
                  onChange={event => setChanges({ ...changes, [row.email]: event.target.value })}>
                  {row.account_role === 'editor' && <option value="editor">Editor · 본인 자료</option>}
                  <option value="owner">Owner</option>
                  <option value="editor_all">Editor · 전체 자료</option>
                  <option value="member">Member · 본인 자료</option>
                  <option value="pending">Guest · 승인 대기</option>
                </select>
                <button className="primary" disabled={Boolean(busy) || chosen === row.account_role}
                  onClick={() => decide(row, chosen)}>적용</button>
              </div>}
            </td>
          </tr>;
        })}</tbody>
      </table></div> : <p className="portal-empty">이 역할에 표시할 계정이 없습니다.</p>}
      {(result.page > 0 || result.more) &&
        <Paging page={result.page} more={result.more} busy={Boolean(busy)} change={page => run('계정 목록 불러오는 중', () => refresh(page))} />}
    </>}
  </section>;
}

