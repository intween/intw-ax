import { activeRoles, allRoles, denied, portalSession, privateHeaders, reply, sameOrigin } from '../../../../lib/session';
import { modelFor } from '../../../../lib/records.mjs';
import { exportWorkbook, previewWorkbook, validateBatch, WorkbookError, workbookLimit } from '../../../../lib/workbooks.mjs';
import { logActivity } from '../../../../lib/activity.mjs';

export const runtime = 'nodejs';

export async function GET(request, { params }) {
  const { kind } = await params;
  const model = modelFor(kind);
  if (!model) return reply({ error: '목록을 찾을 수 없습니다.' }, 404);
  const { db, role } = await portalSession();
  if (!activeRoles.includes(role)) return denied(role);
  const rows = [];
  const key = model.fields[0].key;
  if (new URL(request.url).searchParams.get('template') !== '1') {
    for (;;) {
      let query = db.from(model.table).select(model.fields.map(({ key }) => key).join(',')).order(key).limit(500);
      if (rows.length) query = query.gt(key, rows.at(-1)[key]);
      const { data, error } = await query;
      if (error) return reply({ error: '엑셀을 만들지 못했습니다.' }, 503);
      rows.push(...data);
      if (data.length < 500) break;
      if (rows.length >= 20000) return reply({ error: '다운로드 한도를 초과했습니다.' }, 413);
    }
  }
  try {
    const bytes = await exportWorkbook(kind, rows);
    const template = new URL(request.url).searchParams.get('template') === '1';
    await logActivity(db, { action: 'workbook.export', label: `${model.label} 엑셀 ${template ? '빈 양식' : '내려받기'}${template ? '' : ` · ${rows.length}행`}`,
      fileName: `${kind}.xlsx`, format: 'xlsx', detail: { kind, rows: rows.length, template } });
    return new Response(bytes, {
      headers: {
        ...privateHeaders,
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${kind}.xlsx"`,
      },
    });
  } catch {
    return reply({ error: '엑셀을 만들지 못했습니다.' }, 503);
  }
}

export async function POST(request, { params }) {
  if (!sameOrigin(request)) return reply({ error: '요청 출처를 확인해 주세요.' }, 403);
  const { kind } = await params;
  if (!modelFor(kind)) return reply({ error: '목록을 찾을 수 없습니다.' }, 404);
  const { db, role } = await portalSession();
  if (!allRoles.includes(role)) return denied(role);
  const operation = new URL(request.url).searchParams.get('operation');
  if (operation === 'preview') {
    if (Number(request.headers.get('content-length')) > workbookLimit + 16384) return reply({ error: '파일 크기는 3MB 이하여야 합니다.' }, 413);
    const form = await request.formData().catch(() => null);
    const file = form?.get('file');
    if (!(file instanceof File) || !/\.(xlsx|xlsm)$/i.test(file.name) || file.size === 0 || file.size > workbookLimit) {
      return reply({ error: '3MB 이하의 XLSX 또는 XLSM 파일을 선택해 주세요.' }, 400);
    }
    try {
      const preview = await previewWorkbook(kind, Buffer.from(await file.arrayBuffer()), form.get('sheet'));
      return reply(preview);
    } catch (error) {
      return reply({ error: error instanceof WorkbookError ? error.message : '통합 문서를 읽을 수 없습니다.' }, 422);
    }
  }
  if (operation === 'apply') {
    if (Number(request.headers.get('content-length')) > 4 * 1024 * 1024) return reply({ error: '반영할 데이터가 너무 큽니다.' }, 413);
    const input = await request.json().catch(() => null);
    const entries = Array.isArray(input?.rows) ? input.rows.map((row, index) => ({ input: row, number: index + 1 })) : null;
    const { rows, issues } = validateBatch(kind, entries);
    if (issues.length) return reply({ error: '가져오기 데이터의 검증에 실패했습니다.', issues }, 422);
    const { data, error } = await db.rpc('p2_import', { target: kind, rows });
    if (!error) await logActivity(db, { action: 'workbook.apply', label: `${modelFor(kind).label} 엑셀 반영`, detail: { kind, applied: typeof data === 'object' && data ? data : {} } });
    return error ? reply({ error: '반영에 실패했습니다. 전체 작업이 취소되었습니다.' }, 409) : reply({ applied: data });
  }
  return reply({ error: '가져오기 작업을 확인해 주세요.' }, 400);
}
