import { activeRoles, allRoles, denied, portalSession, reply, sameOrigin } from '../../../../lib/session';
import { modelFor, validateRecord } from '../../../../lib/records.mjs';
import { identifyPerformance } from '../../../../lib/record-key.mjs';

export async function GET(request, { params }) {
  const { kind } = await params;
  const model = modelFor(kind);
  if (!model) return reply({ error: '목록을 찾을 수 없습니다.' }, 404);
  const { db, role } = await portalSession();
  if (!activeRoles.includes(role)) return denied(role);
  const page = Number(new URL(request.url).searchParams.get('page') || 0);
  if (!Number.isInteger(page) || page < 0 || page > 10000) return reply({ error: '페이지를 확인해 주세요.' }, 400);
  const filter = new URL(request.url).searchParams;
  const term = (filter.get('q') || '').trim().slice(0, 60).replace(/[\\%_,()"*]/g, ' ').trim();
  let query = db.from(model.table).select(model.fields.map(({ key }) => key).join(','));
  if (term) query = kind === 'people' ? query.ilike('name', `%${term}%`) : query.or(`title.ilike.%${term}%,client.ilike.%${term}%`);
  if (kind === 'performance' && /^\d{4}$/.test(filter.get('year') || '')) query = query.eq('year', filter.get('year'));
  if (kind === 'people') {
    const department = (filter.get('department') || '').trim().slice(0, 60).replace(/[\\%_,()"*]/g, ' ').trim();
    if (department) query = query.ilike('department', `%${department}%`);
    if (['재직', '퇴사'].includes(filter.get('status'))) query = query.eq('employment_status', filter.get('status'));
  }
  const { data, error } = await query.order(model.fields[0].key).range(page * 50, page * 50 + 50);
  return error ? reply({ error: '목록을 불러오지 못했습니다.' }, 503)
    : reply({ rows: data.slice(0, 50), more: data.length > 50 });
}

export async function POST(request, { params }) {
  if (!sameOrigin(request)) return reply({ error: '요청 출처를 확인해 주세요.' }, 403);
  const { kind } = await params;
  const model = modelFor(kind);
  if (!model) return reply({ error: '목록을 찾을 수 없습니다.' }, 404);
  const { db, role, email } = await portalSession();
  const all = allRoles.includes(role);
  if (!activeRoles.includes(role) || (kind === 'people' && !all)) return denied(role);
  const body = await request.json().catch(() => null);
  if (!body || !['create', 'edit', 'status'].includes(body.action)) return reply({ error: '요청을 확인해 주세요.' }, 400);
  if (body.action === 'status') {
    if (kind !== 'people' || !model.fields.some((field) => field.key === body.field && field.values?.includes(body.value))) {
      return reply({ error: '근무형태 또는 재직상태를 확인해 주세요.' }, 400);
    }
    const { data, error } = await db.from(model.table).update({ [body.field]: body.value }).eq('employee_id', body.key).select('employee_id').maybeSingle();
    return error || !data ? reply({ error: '상태를 변경하지 못했습니다.' }, 409) : reply({ saved: true });
  }

  const input = kind === 'performance' && !all ? { ...body.row, owner_email: email } : body.row;
  const { row, issues } = validateRecord(kind, input);
  if (issues.length) return reply({ error: issues.join(' ') }, 400);
  if (kind === 'performance') identifyPerformance(row);
  const primary = model.fields[0].key;
  if (body.action === 'edit' && row[primary] !== body.key) return reply({ error: '기존 식별자를 확인해 주세요.' }, 400);
  const query = body.action === 'create'
    ? db.from(model.table).insert(row)
    : db.from(model.table).update(row).eq(primary, body.key);
  const { data, error } = await query.select(primary).maybeSingle();
  return error || !data ? reply({ error: '항목을 저장하지 못했습니다. 식별자와 권한을 확인해 주세요.' }, 409) : reply({ saved: true });
}
