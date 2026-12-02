import { NextResponse } from 'next/server.js';
import { requireRfpAccess } from '../../../../modules/rfp/guard.js';
import { actions, FORM_ACTIONS, UserError, MAX_UPLOAD } from '../../../../modules/rfp/service.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'cache-control': 'no-store' };
const reply = (body, status = 200) => NextResponse.json(body, { status, headers });
const fail = (status, code, message) => reply({ error: { code, message } }, status);

async function handle(request, { params }) {
  const { action } = await params;
  const guard = await requireRfpAccess(request);
  if (!guard.ok) return fail(guard.status, guard.code, guard.message);
  if (!Object.hasOwn(actions, action)) return fail(404, 'NOT_FOUND', '지원하지 않는 기능입니다.');
  if (request.method === 'GET' && action !== 'status') return fail(405, 'METHOD', 'POST만 지원합니다.');
  try {
    if (Number(request.headers.get('content-length') || 0) > MAX_UPLOAD * 2 + 1_000_000) throw new UserError('요청이 너무 큽니다.', 413);
    const input = request.method === 'GET' ? undefined : FORM_ACTIONS.has(action) ? await request.formData() : await request.json();
    const result = await actions[action](input);
    if (action === 'compare-pdf') return new NextResponse(result.bytes, { headers: { ...headers, 'content-type': 'application/pdf', 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(result.fileName)}` } });
    return reply(result);
  } catch (e) {
    if (e instanceof UserError) return fail(e.status, 'BAD_REQUEST', e.message);
    // 모듈이 던진 한국어 검증 메시지만 노출하고, 그 외 오류는 일반화한다(원문·경로 누출 방지).
    if (e?.code === 'AI_DISABLED' || (e instanceof Error && /[가-힣]/.test(e.message) && e.message.length < 300)) return fail(422, 'UNPROCESSABLE', e.message);
    return fail(500, 'INTERNAL', '처리하지 못했습니다. 잠시 후 다시 시도하세요.');
  }
}
export { handle as GET, handle as POST };
