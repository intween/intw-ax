#!/usr/bin/env node
// RFP 회귀 코퍼스 점검기 (ROUND 7).
// 사용: node scripts/rfp-corpus-check.mjs [코퍼스폴더] [--out 보고서폴더] [--render] [--only 파일이름]
// 코퍼스(실제 RFP)는 저장소에 두지 않는다. 기본 위치: ~/intlas-private/corpus/*.hwpx
// 각 파일을 합성 인력 6명·실적 10건으로 analyze → fill → 재열기 하고 파일별 JSON/MD 보고서와 지표 요약을 낸다.
// 실데이터·이름·연락처는 쓰지 않는다(합성값만).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { unzipSync } from 'fflate';
const { companyKeyOf, headerScores } = await import(new URL('../modules/rfp/labels.js', import.meta.url));

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const args = process.argv.slice(2);
const flag = n => args.includes(n);
const opt = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const positional = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--out' && args[i - 1] !== '--only');
const dir = positional[0] || path.join(os.homedir(), 'intlas-private', 'corpus');
const outDir = opt('--out') || path.join(os.homedir(), 'intlas-private', 'reports');
const only = opt('--only');
fs.mkdirSync(outDir, { recursive: true });

const { actions } = await import(path.join(ROOT, 'modules/rfp/service.js'));
const hwpx = await import(path.join(ROOT, 'modules/rfp/hwpx.js'));
const { xmlTools } = hwpx;
const { parseXml, descendants, children } = xmlTools;

// ── 합성 데이터 ───────────────────────────────────────────────
const NAMES = ['가나다', '라마바', '사아자', '차카타', '파하거', '너더러'];
const POS = ['대표이사', '팀장', '선임', '대리', '주임', '사원'];
const DEP = ['사업팀', '기획팀', '디자인팀', '콘텐츠팀', '홍보팀', '경영지원'];
const staff = NAMES.map((n, i) => ({ id: 's' + i, name: n, position: POS[i], department: DEP[i], email: `syn${i}@example.test`, phone: `010-0000-000${i}`, age: 30 + i * 3, workType: '상근', hiredOn: `20${16 + i}-03-02`, educationSchool: '합성대학교', educationMajor: i % 2 ? '합성학' : '경영학', educationDegree: i === 0 ? '석사' : '학사' }));
const TITLES = ['2022년 한-아랍 짝꿍 서포터즈 운영 용역', '서울MICE얼라이언스 연구 및 운영 용역', '2026년 애그테크 스타트업 데모데이 운영 대행', '김해창업카페 위탁 운영', '2025 국제교류 공공외교 콘텐츠 제작 및 홍보 대행', '2023년 청년 해외봉사단 모집 홍보 용역', 'K-컬처 페스티벌 기획·운영', '2024 청소년 과학 캠프 운영 용역', '디지털 정책 홍보 영상 제작', '2021 지역상권 활성화 컨설팅'];
const CLIENTS = ['재단법인 한국국제교류재단', '외교부', '한국과학창의재단', '김해시', '서울관광재단', '한국농수산식품유통공사', '(사)한국농식품종합무역지원협회', '과학기술정보통신부', '국립중앙박물관', '경기도'];
const perf = i => {
  const o = { id: 'p' + i, taskName: TITLES[(i - 1) % 10], issuer: CLIENTS[(i - 1) % 10], year: String(2021 + (i % 6)), amount: String(40000000 + i * 17500000), field: '행사 기획·운영' };
  if (i % 3 === 1) { o.startDate = `${o.year}-04-01`; o.endDate = `${o.year}-11-30`; } else if (i % 3 === 2) o.period = `${o.year}.03.02~${o.year}.12.15`; else o.period = '';
  return o;
};
const performance = Array.from({ length: 10 }, (_, i) => perf(i + 1));
const pool = Array.from({ length: 20 }, (_, i) => perf(i + 1));
const SYN_TOKENS = [...staff.map(s => s.name), ...TITLES, ...CLIENTS, '합성대학교', ...DEP];

// ── HWPX 읽기 도우미 ─────────────────────────────────────────
const dec = u8 => new TextDecoder('utf-8').decode(u8);
function open(bytes) {
  const files = unzipSync(new Uint8Array(bytes), { filter: f => !/^(BinData\/|Preview\/PrvImage)/i.test(f.name) });
  const sections = Object.keys(files).filter(n => /^Contents\/section\d+\.xml$/i.test(n)).sort();
  const header = Object.keys(files).find(n => /(^|\/)header\.xml$/i.test(n));
  return { files, sections, header };
}
function charTable(files, header) {
  const out = new Map();
  if (!header) return out;
  const doc = parseXml(files[header]);
  for (const pr of descendants(doc.documentElement, 'charPr')) {
    const one = tag => { const n = children(pr, tag)[0]; return n ? Number(n.getAttribute('hangul') || n.getAttribute('latin') || 100) : 100; };
    out.set(pr.getAttribute('id'), { pt: (Number(pr.getAttribute('height')) || 1000) / 100, ratio: one('ratio'), spacing: one('spacing') === 100 ? 0 : one('spacing') });
  }
  return out;
}
const textOf = n => descendants(n, 't', true).map(x => x.textContent || '').join('');
const norm = s => s.replace(/\s+/g, ' ').trim();
const wide = ch => /[ᄀ-ᇿ⺀-꓏가-힯豈-﫿＀-￯　-〿]/.test(ch);
function tokenWidthEm(tok) { let w = 0; for (const ch of tok) w += wide(ch) ? 1 : /[0-9]/.test(ch) ? 0.55 : /[A-Z]/.test(ch) ? 0.68 : /[.,:;'"|!\-~()·]/.test(ch) ? 0.34 : 0.52; return w; }
function cellsOf(bytes) {
  const { files, sections, header } = open(bytes);
  const chars = charTable(files, header);
  const cells = [];
  for (const sec of sections) {
    const doc = parseXml(files[sec]);
    let ti = 0;
    for (const tbl of descendants(doc.documentElement, 'tbl')) {
      const tid = `${sec}#${ti++}`;
      for (const tc of descendants(tbl, 'tc', true)) {
        const text = norm(descendants(tc, 'p', true).map(textOf).join(' '));
        const sz = children(tc, 'cellSz')[0], mg = children(tc, 'cellMargin')[0], ad = children(tc, 'cellAddr')[0];
        const run = descendants(tc, 'run').find(r => descendants(r, 't', true).some(t => (t.textContent || '').trim()));
        const cp = run ? chars.get(run.getAttribute('charPrIDRef')) : null;
        cells.push({ table: tid, row: ad ? +ad.getAttribute('rowAddr') : -1, col: ad ? +ad.getAttribute('colAddr') : -1, text, width: sz ? +sz.getAttribute('width') / 100 : 0, margin: mg ? (+mg.getAttribute('left') + +mg.getAttribute('right')) / 100 : 0, cp });
      }
    }
  }
  return cells;
}
const bag = list => { const m = new Map(); for (const c of list) if (c.text) m.set(c.text, (m.get(c.text) || 0) + 1); return m; };

// ── 파일 하나 점검 ───────────────────────────────────────────
async function check(file) {
  const name = path.basename(file, '.hwpx');
  const bytes = fs.readFileSync(file);
  const t0 = Date.now();
  const form = () => { const f = new FormData(); f.set('file', new File([bytes], name + '.hwpx')); f.set('ai', '0'); return f; };
  const rep = { file: name, sizeKB: Math.round(bytes.length / 1024) };
  const an = await actions.analyze(form(), {});
  const tables = an.analysis.tables;
  rep.tables = { total: tables.length, recognized: {}, unknown: tables.filter(t => t.kind === 'unknown').length };
  for (const t of tables) if (t.kind !== 'unknown') rep.tables.recognized[t.kind] = (rep.tables.recognized[t.kind] || 0) + 1;
  // '서식 후보'로 남은 확인 필요 표: 빈 칸이 있고 인력·실적·업체 라벨이 보이는 표(본문 안내표는 뺀다).
  const formLike = t => { const cells = t.rows.flat(); if (!cells.some(c => !c.text.trim())) return false; const texts = cells.map(c => c.text); const hs = headerScores(texts); return hs.staff + hs.perf >= 2 || texts.filter(x => companyKeyOf(x)).length >= 2; };
  rep.tables.unknownFormLike = tables.filter(t => t.kind === 'unknown' && formLike(t)).length;
  rep.unknownFormLikeList = tables.filter(t => t.kind === 'unknown' && formLike(t)).map(t => `#${t.index} ${t.rowCount}x${t.colCount} ${t.rows.slice(0, 2).map(r => r.map(c => c.text.slice(0, 10)).join('/')).join(' // ').slice(0, 90)}`);
  rep._unknownForms = tables.filter(t => t.kind === 'unknown' && formLike(t));
  rep.recognizedTables = tables.filter(t => t.kind !== 'unknown').map(t => `#${t.index} ${t.kind}/${t.mode} ${t.rowCount}x${t.colCount}`);
  rep.projectName = an.projectName || '';

  const out = await actions.fill(form(), { staff, performance, pool, notes: { age: false, phone: false } });
  rep.ms = Date.now() - t0;
  const outBytes = Buffer.from(out.dataBase64, 'base64');
  const r = out.report;
  { const done = new Set(r.handled || []); const left = rep._unknownForms.filter(t => !done.has(t.id)); rep.tables.unknownFormLeft = left.length; rep.unknownFormLikeList = left.map(t => `#${t.index} ${t.rowCount}x${t.colCount} ${t.rows.slice(0, 2).map(x => x.map(c => c.text.slice(0, 10)).join('/')).join(' // ').slice(0, 90)}`); delete rep._unknownForms; }
  rep.fill = { companyForms: r.companyForms || 0, orgFilled: r.org || 0, filledCells: r.filledCells, filledRows: r.filledRows, removedRows: r.removedRows, resumes: r.resumes ?? null, overflow: r.overflow, unfilled: (r.unfilled || []).filter(u => u.reason !== '매핑 미지정').length, checks: (r.checks || []).length, warnings: (r.warnings || []).length };
  rep.verification = r.verification ? { checkedCells: r.verification.checkedCells, missing: (r.verification.missingFields || []).length } : null;
  rep.checks = r.checks || [];
  rep.checkLines = rep.checks.length;

  // 재열기
  let re = null;
  try { re = hwpx.analyzeHwpx(outBytes, { fileName: name + '.hwpx' }); rep.reopen = 'ok'; } catch (e) { rep.reopen = '실패: ' + e.message; }

  // 새로 생긴/바뀐 칸(원본에 없던 글) 점검
  const before = cellsOf(bytes), after = cellsOf(outBytes);
  const old = bag(before); const fresh = [];
  for (const c of after) { if (!c.text) continue; const n = old.get(c.text); if (n) old.set(c.text, n - 1); else fresh.push(c); }
  rep.newCells = fresh.length;
  const small = [], narrow = [], over = [], breaks = [];
  const synFilled = fresh.filter(c => SYN_TOKENS.some(t => c.text.includes(t)));
  for (const c of fresh) {
    if (!c.cp) continue;
    const label = `${c.table} (${c.row},${c.col}) “${c.text.slice(0, 24)}”`;
    if (c.cp.pt < 9) small.push(`${label} ${c.cp.pt}pt`);
    if (c.cp.ratio < 90) narrow.push(`${label} 장평 ${c.cp.ratio}%`);
    const avail = c.width - c.margin;
    if (avail > 4) {
      const em = c.cp.pt * (c.cp.ratio / 100) + c.cp.spacing / 100 * c.cp.pt;
      const widest = Math.max(0, ...c.text.split(/\s+/).map(tokenWidthEm)) * Math.max(em, 0.1);
      const whole = tokenWidthEm(c.text.replace(/\s+/g, ' ')) * Math.max(em, 0.1);
      if (widest > avail + 0.5) breaks.push(`${label} 낱말 ${widest.toFixed(0)}pt > 칸 ${avail.toFixed(0)}pt`);
      else if (whole > avail * 3 + 0.5) over.push(`${label} 글 ${whole.toFixed(0)}pt / 칸 ${avail.toFixed(0)}pt`);
    }
  }
  rep.fontCheck = { under9pt: small, ratioUnder90: narrow, syllableBreakRisk: breaks, longOverflow: over };

  // 커버리지: 재열기한 표 중 인식된 표의 칸이 채워졌는가
  let filled = 0, blank = 0; const reasons = {}; const blanks = [];
  const bump = (k, label) => { reasons[k] = (reasons[k] || 0) + 1; blanks.push(`${k}: ${label}`); };
  const handledIds = new Set(r.handled || []);
  if (re) for (const t of re.tables) {
    const flat = t.rows.flat().map(c => c.text.replace(/\s/g, ''));
    // 복제된 개인 이력사항(성명·소속·직책·연령 / 경력 표)도 전용 규칙이 채운다.
    if (t.kind === 'unknown' || handledIds.has(t.id) || (['성명', '소속', '직책'].every(w => flat.includes(w)) && flat.some(x => /^연령|^학력/.test(x))) || (flat.includes('사업명') && flat.some(x => /^참여기간/.test(x)) && flat.includes('담당업무'))) continue; // 이력·조직도·업체 서식은 전용 규칙이 채운다
    if (t.mode === 'repeat') {
      const mapped = new Set(Object.keys(t.columns).map(Number));
      const head = t.rows[t.headerRow] || [];
      const rows = t.rows.slice(t.headerRow + 1).filter(row => row.some(c => c.text.trim()));
      for (let ri = 0; ri < rows.length; ri++) {
        const row = rows[ri];
        if (!row.some(c => SYN_TOKENS.some(k => c.text.includes(k)))) continue; // 채운 줄만 본다
        for (let ci = 0; ci < head.length; ci++) {
          const h = head[ci]?.text?.trim(); if (!h) continue;
          const txt = (row[ci]?.text || '').trim();
          const field = t.columns[ci];
          if (txt && !/^[-–—]$/.test(txt)) { if (mapped.has(ci)) filled++; continue; }
          if (!mapped.has(ci)) { if (!/^(비\s*고|연번|번호|순번|구분|서명|동의)/.test(h)) { blank++; bump('라벨 모름', `#${t.index} 열 “${h}”`); } continue; }
          blank++;
          bump(/certificates|remark|photo|description|share|evidenceVerified/.test(field) ? '데이터 없음' : '칸 못 찾음', `#${t.index} ${h} (${field})`);
        }
      }
    } else if (t.mode === 'pairs') {
      for (const p of t.pairs || []) {
        const v = (t.rows[p.targetRow]?.[p.targetColumn]?.text || '').trim();
        if (v) filled++; else { blank++; bump('데이터 없음', `#${t.index} ${p.field}`); }
      }
    }
  }
  rep.coverage = { filled, blank, pct: filled + blank ? Math.round(1000 * filled / (filled + blank)) / 10 : null, reasons, blanks: blanks.slice(0, 60) };

  // 개인 이력 쪽 수
  const pageBreaks = (b) => { const { files, sections } = open(b); let n = 0; for (const s of sections) n += (dec(files[s]).match(/pageBreak="1"/g) || []).length; return n; };
  rep.pageBreaks = { before: pageBreaks(bytes), after: pageBreaks(outBytes) };
  rep.resumeCheck = { people: staff.length, resumeSheets: r.resumes?.length ?? r.resumes ?? null, ok: (r.resumes?.length ?? r.resumes ?? 0) === 0 ? null : (r.resumes?.length ?? r.resumes) === staff.length };
  rep.synFilledCells = synFilled.length;

  // 렌더(있으면)
  if (flag('--render')) {
    const render = path.join(os.homedir(), 'intlas-private', 'tools', 'render.sh');
    const work = path.join(os.homedir(), 'intlas-private', 'renders', 'r7');
    fs.mkdirSync(work, { recursive: true });
    const inFile = path.join(work, name + '_in.hwpx'), outFile = path.join(work, name + '_out.hwpx');
    fs.writeFileSync(inFile, bytes); fs.writeFileSync(outFile, outBytes);
    if (fs.existsSync(render)) {
      for (const f of [inFile, outFile]) spawnSync(render, [f, work], { stdio: 'ignore', timeout: 300000 });
      const pages = f => { const p = spawnSync('pdfinfo', [f.replace(/\.hwpx$/, '.pdf')]); const m = /Pages:\s+(\d+)/.exec(String(p.stdout)); return m ? +m[1] : null; };
      rep.pages = { before: pages(inFile), after: pages(outFile), delta: null };
      if (rep.pages.before && rep.pages.after) rep.pages.delta = rep.pages.after - rep.pages.before;
    } else rep.pages = 'render.sh 없음';
  }
  return rep;
}

function md(r) {
  const L = [];
  L.push(`# ${r.file} (${r.sizeKB}KB, ${r.ms}ms)`);
  L.push(`- 재열기: ${r.reopen}`);
  L.push(`- 표 ${r.tables.total}개: 인식 ${JSON.stringify(r.tables.recognized)} · 확인 필요 ${r.tables.unknown} (서식 후보 ${r.tables.unknownFormLike}, 채우지 못한 후보 ${r.tables.unknownFormLeft})`);
  L.push(`- 서식 채움: 이력 ${r.fill.resumes ?? 0}쪽 · 조직도 칸 ${r.fill.orgFilled} · 업체 서식 ${r.fill.companyForms}개`);
  L.push(`- 채운 칸 ${r.fill.filledCells} · 채운 줄 ${r.fill.filledRows} · 지운 줄 ${r.fill.removedRows} · 새 글 칸 ${r.newCells}`);
  L.push(`- 커버리지(채운 줄의 인식 칸) ${r.coverage.pct}% (채움 ${r.coverage.filled} / 빈 ${r.coverage.blank}) ${JSON.stringify(r.coverage.reasons)}`);
  L.push(`- 9pt 미만 ${r.fontCheck.under9pt.length}칸 · 장평 90% 미만 ${r.fontCheck.ratioUnder90.length}칸 · 음절 중간 줄바꿈 위험 ${r.fontCheck.syllableBreakRisk.length}칸 · 긴 글 넘침 ${r.fontCheck.longOverflow.length}칸`);
  L.push(`- 쪽 나눔 ${r.pageBreaks.before} → ${r.pageBreaks.after}${r.pages && r.pages.delta !== undefined ? ` · 쪽 수 ${r.pages.before} → ${r.pages.after}` : ''} · 이력 ${JSON.stringify(r.resumeCheck)}`);
  L.push(`- 넘쳐서 못 채운 표: ${r.fill.overflow.map(o => `${o.tableId.split('#')[1]}(${o.filled}/${o.total})`).join(', ') || '없음'}`);
  for (const [k, v] of Object.entries(r.fontCheck)) if (v.length) { L.push(`\n## ${k}`); for (const x of v.slice(0, 80)) L.push('- ' + x); }
  if (r.unknownFormLikeList?.length) { L.push('\n## 확인 필요로 남은 서식 후보 표'); for (const x of r.unknownFormLikeList) L.push('- ' + x); }
  if (r.checks?.length) { L.push('\n## 확인할 것'); for (const x of r.checks) L.push('- ' + x); }
  if (r.coverage.blanks.length) { L.push('\n## 빈 칸'); for (const x of r.coverage.blanks) L.push('- ' + x); }
  return L.join('\n') + '\n';
}

const files = fs.readdirSync(dir).filter(f => f.endsWith('.hwpx') && (!only || f.includes(only))).sort();
const results = [];
for (const f of files) {
  try { const r = await check(path.join(dir, f)); results.push(r); fs.writeFileSync(path.join(outDir, r.file + '.json'), JSON.stringify(r, null, 1)); fs.writeFileSync(path.join(outDir, r.file + '.md'), md(r)); }
  catch (e) { results.push({ file: f, error: e.message }); console.error(f, '실패:', e.stack || e.message); }
}
const row = r => r.error ? `${r.file}\t오류: ${r.error}` : [r.file, `${r.tables.total}`, `${r.tables.unknownFormLeft}/${r.tables.unknownFormLike}/${r.tables.unknown}`, `${r.coverage.pct}%`, `${r.coverage.blank}`, `${r.checkLines}`, `${r.fontCheck.under9pt.length}`, `${r.fontCheck.ratioUnder90.length}`, `${r.fontCheck.syllableBreakRisk.length}`, `${r.fill.overflow.length}`, `${r.pageBreaks.before}→${r.pageBreaks.after}`, r.pages?.delta ?? '-'].join('\t');
const summary = ['파일\t표\t확인필요(남은후보/후보/전체)\t커버리지\t빈칸\t확인할것줄\t<9pt\t장평<90\t음절위험\t넘친표\t쪽나눔\t쪽수변화', ...results.map(row)].join('\n');
fs.writeFileSync(path.join(outDir, 'summary.tsv'), summary + '\n');
console.log(summary);
