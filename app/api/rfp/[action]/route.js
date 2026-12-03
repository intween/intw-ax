import { portalSession, sameOrigin } from '../../../../lib/session.js';
import { createHandler } from '../../../../modules/rfp/handler.js';
import { rfpRecords } from '../../../../modules/rfp/records.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// 세부계획안 묶음 쓰기(Claude)는 수십 초가 걸린다.
export const maxDuration = 120;

const handle = createHandler(portalSession, rfpRecords, sameOrigin);
export { handle as GET, handle as POST };
