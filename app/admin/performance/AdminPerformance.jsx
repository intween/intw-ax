'use client';

import { DataCheck } from '../../../components/ChartCards';
import Records from '../../../components/Records';

export default function AdminPerformance({ session }) {
  return <>
    <div className="portal-intro"><h1>실적 데이터</h1><p className="muted">실적 엑셀을 검증한 뒤 일괄 반영하고, 항목을 직접 고칩니다.</p></div>
    <DataCheck kind="performance" />
    <Records kind="performance" session={session} importable />
  </>;
}
