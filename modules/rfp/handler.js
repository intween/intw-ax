import { activeRoles, allRoles, privateHeaders } from '../../lib/session.js';
import { actions, FORM_ACTIONS, UserError, MAX_UPLOAD } from './service.js';
import { logActivity } from '../../lib/activity.mjs';

/** 내려받기 결과만 기록한다(미리보기·검증·차단은 남기지 않음). */
export function rfpActivity(action, input, result) {
  if (action === 'compare-pdf') return { action: 'rfp.compare_pdf', label: '제안요청서 개정 비교 PDF', fileName: result.fileName, format: 'pdf', detail: { added: Number(input?.added) || 0, removed: Number(input?.removed) || 0 } };
  if (action === 'plan-apply' && result?.dataBase64) return { action: 'rfp.plan', label: `세부계획안 작성 · 문단 ${result.report?.changed ?? 0}개`, fileName: result.fileName, format: 'hwpx', detail: { changed: result.report?.changed ?? 0 } };
  if (action === 'fill-log') return { action: 'rfp.fill', label: `제안요청서 서식 자동 작성 · ${result.cells}칸 · 투입 ${result.team}명${result.ai ? ' · AI' : ''}`, fileName: result.fileName, format: 'hwpx', detail: { cells: result.cells, team: result.team, ai: result.ai } };
  if (action === 'fill-import') return { action: 'rfp.basedata', label: `제안서 기준 데이터 가져오기 · ${result.saved.map(s => `${s.kind} ${s.count}`).join(', ')}`, fileName: input?.get?.('file')?.name || '', format: 'xlsx', detail: { saved: result.saved } };
  if (action !== 'fill' || !result?.dataBase64) return null;
  const pdf = input?.get?.('format') === 'pdf';
  const count = key => { try { return JSON.parse(input.get(key) || '[]').length; } catch { return 0; } };
  const staff = count('staffIds'), performance = count('performanceIds');
  return { action: 'rfp.fill', label: `제안서 서식 채우기 · 인력 ${staff}명 · 실적 ${performance}건`,
    fileName: pdf ? result.fileName.replace(/\.hwpx$/i, '.pdf') : result.fileName, format: pdf ? 'pdf' : 'hwpx',
    detail: { staff, performance, cells: result.report?.filledCells ?? 0 } };
}

const reply = (body, status = 200) => Response.json(body, { status, headers: privateHeaders });
const fail = (status, code, message) => reply({ error: { code, message } }, status);

export function createHandler(authenticate, records, checkOrigin) {
  return async function handle(request, { params }) {
    if (request.method === 'POST' && !checkOrigin(request)) return fail(403, 'ORIGIN', '요청 출처를 확인해 주세요.');
    const { role, db } = await authenticate();
    if (role === 'unavailable') return fail(503, 'AUTH_UNAVAILABLE', '서비스 연결을 확인해 주세요.');
    if (role === 'signed_out') return fail(401, 'UNAUTHENTICATED', '로그인이 필요합니다.');
    if (!activeRoles.includes(role)) return fail(403, 'FORBIDDEN', '이 기능을 사용할 권한이 없습니다.');
    const { action } = await params;
    if (['certificate', 'documents', 'fill-import'].includes(action) && !allRoles.includes(role)) {
      return fail(403, 'FORBIDDEN', '전체 데이터 관리 권한이 필요합니다.');
    }
    if (action !== 'candidates' && !Object.hasOwn(actions, action)) return fail(404, 'NOT_FOUND', '지원하지 않는 기능입니다.');
    if ((request.method === 'GET') !== ['status', 'candidates', 'fill-base'].includes(action)) return fail(405, 'METHOD', '요청 방식을 확인해 주세요.');
    try {
      if (Number(request.headers.get('content-length') || 0) > MAX_UPLOAD + 400_000) throw new UserError('요청이 너무 큽니다.', 413);
      const input = request.method === 'GET' ? undefined : FORM_ACTIONS.has(action) ? await request.formData() : await request.json();
      const visible = await records(db, action, input);
      if (action === 'candidates') return reply({
        staff: visible.staff.map(({ id, name, department }) => ({ id, name, department })),
        performance: visible.performance.map(({ id, taskName, year, endDate, period }) => ({ id, taskName, year, endDate, period })),
      });
      const result = await actions[action](input, visible);
      await logActivity(db, rfpActivity(action, input, result));
      if (action === 'compare-pdf') return new Response(result.bytes, {
        headers: { ...privateHeaders, 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(result.fileName)}` },
      });
      return reply(result);
    } catch (error) {
      if (error instanceof UserError) return fail(error.status, 'BAD_REQUEST', error.message);
      if (error instanceof SyntaxError) return fail(400, 'BAD_REQUEST', '입력 형식을 확인해 주세요.');
      if (error instanceof Error && /[가-힣]/.test(error.message) && error.message.length < 180) {
        return fail(422, 'UNPROCESSABLE', error.message);
      }
      return fail(500, 'INTERNAL', '처리하지 못했습니다. 잠시 후 다시 시도하세요.');
    }
  };
}
