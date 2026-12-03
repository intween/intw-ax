/** 증명서 발급·양식 관리 로직. 요청 검증과 권한 분기는 handler.js, 여기는 순수 동작(테스트 가능). */
import { zipSync, strToU8 } from 'fflate';
import { CERT_FIELDS, CERT_KINDS, buildPerson, guessMapping, listRuns, renderCertificate, toDate } from '../rfp/certificate.js';
import { readHwpxArchive } from '../rfp/hwpx.js';
import { certificatePdf } from './pdf.js';
import * as store from './store.js';

export class UserError extends Error { constructor(message, status = 400) { super(message); this.status = status; } }
export const MAX_PEOPLE = 30;
export const MAX_TEMPLATE = 4 * 1024 * 1024, MAX_SEAL = 1024 * 1024;
export const rosterColumns = 'employee_id,name,email,department,position,work_type,employment_status,hired_on,left_on';
const text = (v, max, label) => {
  if (v == null || v === '') return '';
  if (typeof v !== 'string' || v.length > max) throw new UserError(`${label} 값이 올바르지 않거나 너무 깁니다.`);
  return v.trim();
};
export const kstToday = (now = new Date()) => new Date(now.getTime() + 9 * 3600_000).toISOString().slice(0, 10);

/** 요청 본문 검증 → 정규화된 입력. 개인 값은 이 요청 안에서만 쓰고 저장하지 않는다. */
export function parseGenerate(body, now = new Date()) {
  if (!body || typeof body !== 'object') throw new UserError('요청이 올바르지 않습니다.');
  if (!Object.hasOwn(CERT_KINDS, body.kind)) throw new UserError('증명서 종류를 선택하세요.');
  if (!['pdf', 'hwpx', 'both'].includes(body.format ?? 'pdf')) throw new UserError('출력 형식을 확인하세요.');
  const people = body.people;
  if (!Array.isArray(people) || !people.length) throw new UserError('발급할 사람을 한 명 이상 선택하세요.');
  if (people.length > MAX_PEOPLE) throw new UserError(`한 번에 최대 ${MAX_PEOPLE}명까지 발급할 수 있습니다.`);
  const ids = people.map(p => p?.id);
  if (ids.some(id => typeof id !== 'string' || !id || id.length > 100) || new Set(ids).size !== ids.length) throw new UserError('선택한 사람 목록을 확인하세요.');
  const issuedOn = body.issuedOn ? String(body.issuedOn) : kstToday(now);
  if (!toDate(issuedOn)) throw new UserError('발급일을 날짜로 입력하세요.');
  return {
    kind: body.kind, format: body.format ?? 'pdf', issuedOn, purpose: text(body.purpose, 100, '용도'),
    people: people.map(p => ({ id: p.id, dept: text(p.dept, 120, '부서'), title: text(p.title, 120, '직위'), address: text(p.address, 200, '주소'),
      birthDate: text(p.birthDate, 20, '생년월일'), gender: text(p.gender, 10, '성별'), joinDate: text(p.joinDate, 20, '입사일'),
      leaveDate: text(p.leaveDate, 20, '퇴사일'), duty: text(p.duty, 300, '담당업무') })),
  };
}

export async function loadRoster(db, ids) {
  const { data, error } = await db.from('p2_people').select(rosterColumns).in('employee_id', ids);
  if (error) throw new UserError('명부를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.', 503);
  const byId = new Map(data.map(r => [r.employee_id, r]));
  if (ids.some(id => !byId.has(id))) throw new UserError('선택한 사람을 명부에서 찾지 못했거나 볼 수 있는 권한이 없습니다.', 403);
  return byId;
}

/** 비공개 인적사항(생년월일·성별·주소). RLS로 Owner·전체관리자만 행이 보이고, 못 읽으면 빈 값으로 둔다(직접 입력 우선). */
export async function loadPrivate(db, ids) {
  try {
    const { data, error } = await db.from('p2_people_private').select('employee_id,birth_date,gender,address,personal_email').in('employee_id', ids);
    return new Map(error || !Array.isArray(data) ? [] : data.map(r => [r.employee_id, r]));
  } catch { return new Map(); }
}

/** 화면에 기본값으로 보여 줄 비공개 값. RLS로 못 읽으면 빈 객체. */
export const privateDefaults = priv => Object.fromEntries([...priv].map(([id, r]) => [id, {
  birthDate: r.birth_date ?? '', gender: r.gender ?? '', address: r.address ?? '', personalEmail: r.personal_email ?? '' }]));

export function parseIds(raw) {
  const ids = String(raw ?? '').split(',').map(s => s.trim()).filter(Boolean);
  if (!ids.length || ids.length > MAX_PEOPLE || ids.some(id => id.length > 100) || new Set(ids).size !== ids.length) throw new UserError('선택한 사람 목록을 확인하세요.');
  return ids;
}

const mailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** 개인 이메일 저장(비우면 지움). 다른 비공개 값은 그대로 둔다. */
export async function savePersonalEmail(db, body) {
  const id = body?.id, email = String(body?.email ?? '').trim().toLowerCase();
  if (typeof id !== 'string' || !id || id.length > 100) throw new UserError('사람을 확인하세요.');
  if (email && (email.length > 254 || !mailPattern.test(email))) throw new UserError('이메일 주소를 확인하세요.');
  await loadRoster(db, [id]);
  const { error } = await db.from('p2_people_private').upsert({ employee_id: id, personal_email: email || null, updated_at: new Date().toISOString() }, { onConflict: 'employee_id' });
  if (error) throw new UserError('개인 이메일을 저장하지 못했습니다.', 503);
}

const safe = s => s.replace(/[^0-9A-Za-z가-힣]/g, '');
/**
 * 발급. role이 owner일 때만 HWPX(비공개 양식)와 직인을 쓴다.
 * 반환: { files:[{name,bytes,type}], warnings:[string], count }
 */
export async function generate({ db, role, input, roster, priv = new Map(), now = new Date() }) {
  const wantPdf = input.format !== 'hwpx', wantHwpx = input.format !== 'pdf', owner = role === 'owner';
  if (wantHwpx && !owner) throw new UserError('HWPX 양식 출력은 Owner만 사용할 수 있습니다. PDF를 선택하세요.', 403);
  let template = null, company = { ...store.defaultCompany }, seal = null;
  if (owner) {
    [company, seal] = await Promise.all([store.readCompany(db), wantPdf ? store.readSeal(db) : null]);
    if (wantHwpx) {
      template = await store.readTemplate(db, input.kind);
      if (!template) throw new UserError(`${CERT_KINDS[input.kind]} HWPX 양식이 아직 등록되지 않았습니다. 양식 관리에서 업로드하세요.`);
      if (!Object.keys(template.mapping).length) throw new UserError(`${CERT_KINDS[input.kind]} 양식의 항목 연결이 아직 없습니다. 양식 관리에서 연결을 저장하세요.`);
    }
  } else company = { ...store.defaultCompany, ...(await store.readCompany(db).catch(() => ({}))) };
  const files = [], warnings = [], problems = [], used = new Set();
  const name = (base, ext) => { let n = `${base}.${ext}`, i = 2; while (used.has(n)) n = `${base}_${i++}.${ext}`; used.add(n); return n; };
  for (const item of input.people) {
    const row = roster.get(item.id);
    if (input.kind === 'employment' && row.employment_status !== '재직') { problems.push(`${row.name}: 퇴사자는 재직증명서를 발급할 수 없습니다. 경력증명서를 선택하세요.`); continue; }
    const hired = item.joinDate || row.hired_on || '', left = item.leaveDate || row.left_on || '';
    if (!hired) { problems.push(`${row.name}: 입사일이 없습니다. 입사일을 입력하세요.`); continue; }
    if (input.kind === 'career' && row.employment_status === '퇴사' && !left) { problems.push(`${row.name}: 퇴사일이 없습니다. 퇴사일을 입력하세요.`); continue; }
    const p = priv.get(item.id) || {};
    const birthDate = item.birthDate || p.birth_date || '', gender = item.gender || p.gender || '', address = item.address || p.address || '';
    let person;
    try {
      person = buildPerson({ name: row.name, dept: item.dept || row.department, title: item.title || row.position, address,
        joinDate: hired, leaveDate: input.kind === 'career' ? left : '', birthDate, gender, purpose: input.purpose, duty: item.duty },
      now, { issuedOn: input.issuedOn, kind: input.kind });
    } catch (e) { problems.push(`${row.name}: ${e.message}`); continue; }
    if (!address) person.warn.push('주소가 비어 있습니다.');
    if (!birthDate) person.warn.push('생년월일이 없어 주민등록번호란을 비웠습니다.');
    if (input.kind === 'career' && !item.duty) person.warn.push('담당업무가 비어 있습니다.');
    if (!input.purpose) person.warn.push('용도가 비어 있습니다.');
    const base = `${CERT_KINDS[input.kind]}_${safe(row.name)}_${person.issuedStamp}`;
    if (wantPdf) files.push({ name: name(base, 'pdf'), type: 'application/pdf', who: row.name, bytes: await certificatePdf(person, { company, seal }) });
    if (wantHwpx) {
      try {
        const out = renderCertificate(template.bytes, template.mapping, person, { fileName: '양식.hwpx' });
        files.push({ name: name(base, 'hwpx'), type: 'application/hwp+zip', who: row.name, bytes: out.bytes });
        person.warn = [...new Set([...person.warn, ...out.warnings])];
      } catch (e) { problems.push(`${row.name}: HWPX 작성 실패 — ${e.message}`); continue; }
    }
    for (const w of person.warn) warnings.push(`${row.name}: ${w}`);
  }
  if (problems.length) throw new UserError(problems.join('\n'), 422);
  return { files, warnings, count: input.people.length };
}

export function pack(result) {
  if (result.files.length === 1) { const [f] = result.files; return { fileName: f.name, bytes: f.bytes, contentType: f.type }; }
  const entries = Object.fromEntries(result.files.map(f => [f.name, [f.bytes, { level: 0 }]]));
  if (result.warnings.length) entries['발급_확인사항.txt'] = [strToU8(result.warnings.join('\n')), { level: 6 }];
  return { fileName: `증명서_${result.count}명.zip`, bytes: zipSync(entries), contentType: 'application/zip' };
}

/* ───────── 양식 관리 ───────── */
export async function settingsSummary(db) {
  const [presence, company] = await Promise.all([store.listPresence(db), store.readCompany(db)]);
  const kinds = [];
  for (const kind of store.KINDS) {
    const present = kind === 'employment' ? presence.hasEmployment : presence.hasCareer;
    kinds.push({ kind, label: CERT_KINDS[kind], present, updatedAt: presence[kind], mapping: present ? (await store.readTemplate(db, kind)).mapping : {} });
  }
  return { kinds, company, seal: presence.seal, fields: CERT_FIELDS };
}
export async function templateRuns(db, kind) {
  const tpl = await store.readTemplate(db, kind);
  if (!tpl) throw new UserError('먼저 양식 HWPX를 업로드하세요.', 404);
  const runs = listRuns(tpl.bytes);
  return { runs, guess: guessMapping(runs), mapping: tpl.mapping };
}
export async function uploadTemplate(db, kind, name, bytes) {
  if (!/\.hwpx$/i.test(name)) throw new UserError('HWPX 파일만 올릴 수 있습니다. 한컴오피스에서 HWPX로 저장해 주세요.');
  if (!bytes.length || bytes.length > MAX_TEMPLATE) throw new UserError('양식은 4MB 이하 HWPX만 올릴 수 있습니다.', 413);
  try { readHwpxArchive(bytes, { fileName: name }); } catch (e) { throw new UserError(`양식을 읽지 못했습니다. ${e.message}`.slice(0, 170), 422); }
  const runs = listRuns(bytes);
  await store.saveTemplate(db, kind, bytes);
  return { runs, guess: guessMapping(runs) };
}
export async function saveMapping(db, kind, mapping) {
  if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping)) throw new UserError('항목 연결 형식이 올바르지 않습니다.');
  const clean = {};
  for (const [k, v] of Object.entries(mapping)) {
    if (!CERT_FIELDS.includes(k)) throw new UserError('알 수 없는 항목입니다.');
    if (typeof v !== 'string' || v.length > 500) throw new UserError('연결한 문구가 올바르지 않습니다.');
    if (v) clean[k] = v;
  }
  if (!Object.keys(clean).length) throw new UserError('연결한 항목이 하나도 없습니다.');
  if (new Set(Object.values(clean)).size !== Object.values(clean).length) throw new UserError('서로 다른 항목에 같은 문구를 연결할 수 없습니다.');
  const { runs } = await templateRuns(db, kind);
  const present = new Set(runs.map(r => r.text)), absent = Object.entries(clean).filter(([, v]) => !present.has(v)).map(([k]) => k);
  if (absent.length) throw new UserError(`양식에 없는 문구가 연결되어 있습니다: ${absent.join(', ')}`, 422);
  await store.saveMapping(db, kind, clean);
}
export async function saveCompany(db, input) {
  const company = { name: text(input?.name, 100, '회사명') || store.defaultCompany.name, ceo: text(input?.ceo, 60, '대표이사'), address: text(input?.address, 160, '주소') };
  await store.saveCompany(db, company);
}
export async function uploadSeal(db, bytes) {
  if (!bytes.length || bytes.length > MAX_SEAL) throw new UserError('직인 이미지는 1MB 이하 PNG 또는 JPG만 올릴 수 있습니다.', 413);
  if (!store.sealType(bytes)) throw new UserError('직인은 PNG 또는 JPG 이미지여야 합니다.');
  await store.saveSeal(db, bytes);
}
