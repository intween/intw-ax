import { portalSession, sameOrigin } from '../../../../lib/session.js';
import { createHandler } from '../../../../modules/rfp/handler.js';
import { rfpRecords } from '../../../../modules/rfp/records.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const handle = createHandler(portalSession, rfpRecords, sameOrigin);
export { handle as GET, handle as POST };
