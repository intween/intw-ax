import { portalSession, sameOrigin } from '../../../../lib/session.js';
import { createCertificateHandler } from '../../../../modules/certificates/handler.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const handle = createCertificateHandler(portalSession, sameOrigin);
export { handle as GET, handle as POST };
