/** /api/certificates/[action] — 세션·권한·출처 검사 후 service.js 호출. authenticate/checkOrigin은 주입(테스트용). */
import { allRoles, privateHeaders } from '../../lib/session.js';
import { logActivity } from '../../lib/activity.mjs';
import { CERT_KINDS } from '../rfp/certificate.js';
import * as svc from './service.js';
import { StoreError, KINDS, removeTemplate, removeSeal } from './store.js';

const reply = (body, status = 200) => Response.json(body, { status, headers: privateHeaders });
const fail = (status, message) => reply({ error: message }, status);

// 액션별: 허용 역할, 메서드. 양식 관리는 Owner만, 발급·명부는 Owner와 전체 열람 Editor.
export const ACTIONS = {
  people: { roles: allRoles, methods: ['GET'] },
  history: { roles: ['owner'], methods: ['GET'] },
  generate: { roles: allRoles, methods: ['POST'] },
  private: { roles: allRoles, methods: ['GET'] },
  contact: { roles: ['owner'], methods: ['POST'] },
  settings: { roles: ['owner'], methods: ['GET', 'POST'] },
};

async function allPeople(db) {
  const rows = [];
  for (;;) {
    let q = db.from('p2_people').select(svc.rosterColumns).order('employee_id').limit(250);
    if (rows.length) q = q.gt('employee_id', rows.at(-1).employee_id);
    const { data, error } = await q;
    if (error) throw new svc.UserError('명부를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.', 503);
    rows.push(...data);
    if (data.length < 250) return rows;
    if (rows.length > 5000) throw new svc.UserError('명부가 너무 커서 모두 불러오지 못했습니다.', 422);
  }
}

export function createCertificateHandler(authenticate, checkOrigin, { now = () => new Date() } = {}) {
  return async function handle(request, { params }) {
    const { action } = await params;
    const spec = Object.hasOwn(ACTIONS, action) ? ACTIONS[action] : null;
    if (!spec) return fail(404, '지원하지 않는 기능입니다.');
    if (!spec.methods.includes(request.method)) return fail(405, '요청 방식을 확인해 주세요.');
    if (request.method === 'POST' && !checkOrigin(request)) return fail(403, '요청 출처를 확인해 주세요.');
    const { role, db, email } = await authenticate();
    if (role === 'unavailable') return fail(503, '서비스 연결을 확인해 주세요.');
    if (role === 'signed_out') return fail(401, '로그인이 필요합니다.');
    if (!spec.roles.includes(role)) return fail(403, '이 작업을 수행할 권한이 없습니다.');
    try {
      if (Number(request.headers.get('content-length') || 0) > svc.MAX_TEMPLATE + 400_000) throw new svc.UserError('요청이 너무 큽니다.', 413);
      if (action === 'people') return reply({ people: await allPeople(db), today: svc.kstToday(now()) });
      // 선택한 사람의 비공개 값(생년월일·성별·주소·개인 이메일). RLS로 Owner·전체관리자만 값이 온다.
      if (action === 'private') {
        const ids = svc.parseIds(new URL(request.url).searchParams.get('ids'));
        return reply({ people: svc.privateDefaults(await svc.loadPrivate(db, ids)) });
      }
      if (action === 'contact') {
        await svc.savePersonalEmail(db, await request.json().catch(() => { throw new svc.UserError('요청 형식을 확인해 주세요.'); }));
        await logActivity(db, { action: 'certificate.contact', label: '개인 이메일 저장 · 1명' });
        return reply({ ok: true });
      }
      if (action === 'history') {
        const { data, error } = await db.from('p2_certificate_log').select('id,created_at,issued_by,kind,format,people_count,purpose').order('created_at', { ascending: false }).limit(30);
        if (error) throw new svc.UserError('발급 이력을 불러오지 못했습니다.', 503);
        return reply({ rows: data });
      }
      if (action === 'generate') {
        const input = svc.parseGenerate(await request.json().catch(() => { throw new svc.UserError('요청 형식을 확인해 주세요.'); }), now());
        const roster = await svc.loadRoster(db, input.people.map(p => p.id));
        const priv = await svc.loadPrivate(db, input.people.map(p => p.id));
        const result = await svc.generate({ db, role, input, roster, priv, now: now() });
        const out = svc.pack(result);
        // 활동 기록에도 성명 등 개인 값은 남기지 않는다(종류·인원·형식만).
        await logActivity(db, { action: 'certificate.issue', label: `${CERT_KINDS[input.kind] ?? '증명서'} 발급 · ${result.count}명`,
          fileName: out.fileName.endsWith('.zip') ? out.fileName : `${CERT_KINDS[input.kind] ?? '증명서'}.${out.fileName.split('.').pop()}`,
          format: out.fileName.split('.').pop(), detail: { kind: input.kind, people: result.count, format: input.format } });
        // 이력에는 누가·무슨 증명서를·몇 명에게만 남긴다(성명·주민번호 등 개인 값 없음). 실패해도 발급은 막지 않는다.
        await db.from('p2_certificate_log').insert({ issued_by: email ?? 'unknown', kind: input.kind, format: input.format, people_count: result.count, purpose: input.purpose || null }).then(() => {}, () => {});
        return new Response(out.bytes, { headers: { ...privateHeaders, 'Content-Type': out.contentType,
          'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(out.fileName)}`,
          'X-Certificate-Warnings': encodeURIComponent(JSON.stringify(result.warnings.slice(0, 60))),
          'Access-Control-Expose-Headers': 'X-Certificate-Warnings, Content-Disposition' } });
      }
      // settings
      if (request.method === 'GET') {
        const kind = new URL(request.url).searchParams.get('runs');
        if (kind) { if (!KINDS.includes(kind)) throw new svc.UserError('양식 종류를 확인하세요.'); return reply(await svc.templateRuns(db, kind)); }
        return reply(await svc.settingsSummary(db));
      }
      const form = await request.formData().catch(() => { throw new svc.UserError('요청 형식을 확인해 주세요.'); });
      const op = form.get('op'), kind = form.get('kind');
      const bytesOf = async key => {
        const f = form.get(key);
        if (!f || typeof f === 'string' || typeof f.arrayBuffer !== 'function') throw new svc.UserError('파일을 선택하세요.');
        return { name: String(f.name || ''), bytes: new Uint8Array(await f.arrayBuffer()) };
      };
      const needKind = () => { if (!KINDS.includes(kind)) throw new svc.UserError('양식 종류를 확인하세요.'); };
      const json = key => { try { return JSON.parse(form.get(key)); } catch { throw new svc.UserError('요청 값을 확인하세요.'); } };
      if (op === 'template') { needKind(); const f = await bytesOf('file'); return reply(await svc.uploadTemplate(db, kind, f.name, f.bytes)); }
      if (op === 'mapping') { needKind(); await svc.saveMapping(db, kind, json('mapping')); }
      else if (op === 'company') await svc.saveCompany(db, json('company'));
      else if (op === 'seal') await svc.uploadSeal(db, (await bytesOf('file')).bytes);
      else if (op === 'remove-template') { needKind(); await removeTemplate(db, kind); }
      else if (op === 'remove-seal') await removeSeal(db);
      else throw new svc.UserError('지원하지 않는 요청입니다.');
      return reply(await svc.settingsSummary(db));
    } catch (error) {
      if (error instanceof svc.UserError || error instanceof StoreError) return fail(error.status, error.message);
      return fail(500, '처리하지 못했습니다. 잠시 후 다시 시도하세요.');
    }
  };
}
