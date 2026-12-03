'use client';
import { useEffect, useState } from 'react';
import { Feedback, Help, useWork, workApi } from '../../components/work';
import { CandidateList, download, useCandidates } from '../rfp/RfpClient';

const packKey = 'ax-proposal-draft';

export default function ProposalClient() {
  const w = useWork();
  const [draft, setDraft] = useState({ bidName: '', text: '', forms: [], staffIds: [], performanceIds: [] });
  const [company, setCompany] = useState(''), [theme, setTheme] = useState('navy');
  const [plan, setPlan] = useState(null);   // { slides, spec, themes }
  const candidates = useCandidates(true);
  useEffect(() => { try { const s = sessionStorage.getItem(packKey); if (s) setDraft((d) => ({ ...d, ...JSON.parse(s) })); } catch {} }, []);
  const body = (extra = {}) => ({ ...draft, company, theme, ...extra });
  const compose = () => w.run('구성 만드는 중', async () => setPlan(await workApi('proposal', { body: body({ action: 'preview' }) })));
  const edit = (i, patch) => setPlan((p) => ({ ...p, slides: p.slides.map((s, j) => (j === i ? { ...s, ...patch } : s)) }));
  const move = (i, d) => setPlan((p) => { const s = [...p.slides]; const j = i + d; if (j < 0 || j >= s.length) return p; [s[i], s[j]] = [s[j], s[i]]; return { ...p, slides: s }; });
  const build = () => w.run('PPT 만드는 중', async () => {
    const r = await workApi('proposal', { body: body({ action: 'build', slides: plan.slides }) });
    download(r.dataBase64, r.fileName, 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
  }, 'PPT 초안을 내려받았습니다. 붉은 [작성 필요] 항목을 채워 완성하세요.');
  const todo = plan?.slides.reduce((n, s) => n + s.bullets.filter((b) => b.startsWith('[작성 필요]')).length, 0) ?? 0;
  return <>
    <section className="portal-card">
      <h2>1. 제안 자료 확인 <Help label="제안 자료">입찰공고 화면에서 ‘제안서 구성으로’를 누르면 사업명·본문·선택한 실적과 인력이 자동으로 넘어옵니다. 직접 입력해도 됩니다.</Help></h2>
      <div className="ax-form-grid">
        <label>사업명<input value={draft.bidName} maxLength={200} onChange={(e) => setDraft({ ...draft, bidName: e.target.value })} /></label>
        <label>제안사명<input value={company} maxLength={60} onChange={(e) => setCompany(e.target.value)} /></label>
        <label className="wide">제안요청서 본문 (과업 범위·평가항목·사업 기간을 읽습니다)<textarea rows={6} value={draft.text} onChange={(e) => setDraft({ ...draft, text: e.target.value })} /></label></div>
      {draft.forms.length > 0 && <p className="muted">제출 서식 {draft.forms.length}건을 마지막 슬라이드에 체크리스트로 넣습니다.</p>}
      {candidates.data && <div className="rfp-grid">
        <CandidateList label="투입 인력" rows={candidates.data.staff} values={draft.staffIds} setValues={(v) => setDraft({ ...draft, staffIds: v })} describe={(r) => [r.name, r.department].filter(Boolean).join(' · ')} />
        <CandidateList label="유사 실적" rows={candidates.data.performance} values={draft.performanceIds} setValues={(v) => setDraft({ ...draft, performanceIds: v })} describe={(r) => [r.taskName, r.year].filter(Boolean).join(' · ')} /></div>}
      <div className="portal-actions" style={{ marginTop: 12 }}><button className="primary" disabled={Boolean(w.busy) || !draft.bidName.trim()} onClick={compose}>슬라이드 구성 만들기</button>
        <Help label="구성 규칙">AI 없이 규칙으로 만듭니다. 문서에서 찾지 못한 내용은 지어내지 않고 붉은 [작성 필요]로 남깁니다. 디자이너 템플릿은 쓰지 않는 단순한 편집용 초안입니다.</Help></div>
      <Feedback {...w} />
    </section>
    {plan && <section className="portal-card" style={{ marginTop: 16 }}>
      <h2>2. 슬라이드 구성 {todo > 0 && <span className="ax-badge warn">작성 필요 {todo}곳</span>}</h2>
      <div className="ax-filters"><label>색상<select value={theme} onChange={(e) => setTheme(e.target.value)}>{plan.themes.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</select></label></div>
      <ol className="ax-outline">{plan.slides.map((s, i) => <li key={i} className="portal-edit">
        <div className="portal-actions"><input aria-label={`${i + 1}번 슬라이드 제목`} value={s.title} maxLength={120} onChange={(e) => edit(i, { title: e.target.value })} style={{ flex: 1 }} />
          <button aria-label="위로" disabled={i === 0} onClick={() => move(i, -1)}>↑</button><button aria-label="아래로" disabled={i === plan.slides.length - 1} onClick={() => move(i, 1)}>↓</button>
          <button aria-label="슬라이드 삭제" onClick={() => setPlan((p) => ({ ...p, slides: p.slides.filter((_, j) => j !== i) }))}>삭제</button></div>
        <textarea aria-label={`${i + 1}번 슬라이드 내용`} rows={Math.min(8, s.bullets.length + 1)} style={{ width: '100%' }} value={s.bullets.join('\n')} onChange={(e) => edit(i, { bullets: e.target.value.split('\n') })} />
      </li>)}</ol>
      <div className="portal-actions"><button onClick={() => setPlan((p) => ({ ...p, slides: [...p.slides, { type: 'custom', title: '새 슬라이드', bullets: ['[작성 필요] 내용'] }] }))}>슬라이드 추가</button>
        <button className="primary" disabled={Boolean(w.busy) || !plan.slides.length} onClick={build}>PPT 초안 내려받기</button></div>
    </section>}
  </>;
}
