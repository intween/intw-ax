'use client';

import { useCallback, useEffect, useState } from 'react';
import { useWorkspaceSection } from '../../components/WorkspaceShell';
import IssueTab from './IssueTab';
import MailComposer from './MailComposer';
import TemplateSettings from './TemplateSettings';
import { callJson, useRoster } from './shared';

function History() {
  const [rows, setRows] = useState(null);
  useEffect(() => { callJson('/api/certificates/history').then(d => setRows(d.rows)).catch(() => setRows([])); }, []);
  if (!rows?.length) return null;
  const kinds = { employment: '재직증명서', career: '경력증명서' };
  return <section className="portal-card cert-card"><h2>최근 발급 이력</h2>
    <p className="muted">누가·어떤 증명서를·몇 명에게 발급했는지만 기록합니다. 성명·주민번호 등 개인 값은 남기지 않습니다.</p>
    <div className="table-wrap"><table><thead><tr><th scope="col">일시</th><th scope="col">발급자</th><th scope="col">종류</th><th scope="col">인원</th><th scope="col">용도</th></tr></thead>
      <tbody>{rows.map(r => <tr key={r.id}><td>{new Date(r.created_at).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })}</td><td>{r.issued_by}</td>
        <td>{kinds[r.kind]} · {r.format.toUpperCase()}</td><td>{r.people_count}명</td><td>{r.purpose ?? '—'}</td></tr>)}</tbody></table></div>
  </section>;
}

export default function CertificatesClient({ owner, showHistory = true, mailEnabled, initialTab }) {
  const tabs = [['issue', '발급'], ...(owner ? [['mail', '메일 발송'], ['templates', '양식 관리']] : [])];
  const [current, select] = useWorkspaceSection('tab', 'issue', initialTab);
  const tab = tabs.some(([id]) => id === current) ? current : 'issue';
  const roster = useRoster();
  const [templates, setTemplates] = useState(null);
  const loadTemplates = useCallback(async () => {
    try { const d = await callJson('/api/certificates/settings'); setTemplates(Object.fromEntries(d.kinds.map(k => [k.kind, k.present && Object.keys(k.mapping).length > 0]))); } catch { setTemplates({}); }
  }, []);
  useEffect(() => { if (owner && tab === 'issue') loadTemplates(); }, [owner, tab, loadTemplates]);
  return <>
    <nav className="cert-tabs" aria-label="증명서 메뉴">
      {tabs.map(([id, label]) => <button key={id} type="button" aria-pressed={tab === id} aria-current={tab === id ? 'page' : undefined} onClick={() => select(id)}>{label}</button>)}
    </nav>
    {tab === 'issue' && <><IssueTab roster={roster} owner={owner} templates={templates} />{owner && showHistory && <History />}</>}
    {tab === 'mail' && owner && <MailComposer mailEnabled={mailEnabled} roster={roster} />}
    {tab === 'templates' && owner && <TemplateSettings onTemplates={setTemplates} />}
  </>;
}
