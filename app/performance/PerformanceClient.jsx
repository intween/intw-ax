'use client';

import { PerformanceCharts, DataCheck } from '../../components/ChartCards';
import Records from '../../components/Records';

export default function PerformanceClient({ session }) {
  return <>
    <PerformanceCharts filterable />
    {session.manage && <DataCheck kind="performance" />}
    <Records kind="performance" session={session} />
  </>;
}
