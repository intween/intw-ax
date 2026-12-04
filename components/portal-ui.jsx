'use client';

// 화면들이 함께 쓰는 작은 도구: 서버 호출(api/submit), 진행 상태(useActivity/Feedback), 쪽 이동(Paging).
import { useCallback, useState } from 'react';

export const roleLabels = {
  owner: 'Owner',
  editor: 'Editor · 내 데이터',
  editor_all: '기획실·인사팀 · 전체 데이터',
  member: 'Member · 내 데이터',
};

export async function api(url, options) {
  const response = await fetch(url, { cache: 'no-store', ...options });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || '요청을 처리하지 못했습니다.');
  return result;
}

export function submit(url, payload) {
  return api(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
}

export function useActivity() {
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState(null);
  const run = useCallback(async (label, action) => {
    setBusy(label);
    setMessage(null);
    try {
      await action();
    } catch (error) {
      setMessage({ text: error.message, error: true });
    } finally {
      setBusy('');
    }
  }, []);
  return { busy, message, setMessage, run };
}

export function Feedback({ busy, message }) {
  return <>
    {busy && <div className="portal-progress" role="status"><progress aria-label={busy} /><span>{busy}</span></div>}
    {message && <p className={message.error ? 'portal-error' : 'portal-success'} role={message.error ? 'alert' : 'status'}>{message.text}</p>}
  </>;
}

export function Paging({ page, more, busy, change }) {
  return <div className="portal-actions portal-pages">
    <button disabled={page === 0 || busy} onClick={() => change(page - 1)}>이전</button>
    <span>{page + 1} 페이지</span>
    <button disabled={!more || busy} onClick={() => change(page + 1)}>다음</button>
  </div>;
}

