'use client';

import { useEffect, useState } from 'react';

/** 화면 표시 설정(Owner가 켜고 끔)을 읽는다. 읽기 전·실패 시에는 모두 보이는 기본값. */
export function useDisplay() {
  const [display, setDisplay] = useState({ certificateHistory: true, activity: true });
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/display', { cache: 'no-store', signal: controller.signal }).then(r => (r.ok ? r.json() : null))
      .then(d => { if (d) setDisplay(d); }).catch(() => {});
    return () => controller.abort();
  }, []);
  return display;
}
