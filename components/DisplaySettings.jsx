'use client';

import { useEffect, useState } from 'react';

const items = [
  ['certificateHistory', '증명서 발급 이력', '증명서 발급 화면 아래의 ‘최근 발급 이력’(누가·언제·몇 명) 카드'],
  ['activity', '활동 기록', '설정 › 활동 기록 메뉴와 화면(누가 무엇을 내려받고 발급했는지). 끄면 모든 사용자에게 숨겨집니다.'],
];

/** Owner 전용: 이력·활동 기록을 화면에서 켜고 끈다. 끄더라도 기록은 계속 남는다. */
export default function DisplaySettings({ reloadOnChange = false }) {
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState(null);
  useEffect(() => { fetch('/api/display', { cache: 'no-store' }).then(r => r.json()).then(setState).catch(() => setState({ certificateHistory: true, activity: true })); }, []);
  async function toggle(key, on) {
    setBusy(key); setError(null);
    try {
      const response = await fetch('/api/display', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ [key]: on }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || '설정을 저장하지 못했습니다.');
      setState(data); if (reloadOnChange) window.location.reload();
    } catch (e) { setError(e.message); } finally { setBusy(''); }
  }
  return <section className="portal-card ax-display-settings">
    <h2>표시 설정</h2>
    <p className="muted">끄면 화면에서만 숨깁니다. 기록은 계속 남고, 다시 켜면 그대로 보입니다.</p>
    {error && <p className="portal-error" role="alert">{error}</p>}
    {!state ? <p className="muted">불러오는 중</p> : <ul>{items.map(([key, label, description]) => <li key={key}>
      <label className="ax-switch">
        <input type="checkbox" role="switch" checked={state[key]} disabled={Boolean(busy)} onChange={e => toggle(key, e.target.checked)} />
        <span><span><strong>{label}</strong> <em>{state[key] ? '표시' : '숨김'}</em></span><small>{description}</small></span>
      </label>
    </li>)}</ul>}
  </section>;
}
