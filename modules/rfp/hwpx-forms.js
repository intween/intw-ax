/**
 * 제안요청서 별지 서식 전용 채우기: 개인정보 동의서(서식9), 참여인력 이력사항 블록(서식5)과 공통 표 보정(행 삭제·높이 맞춤·예시 행).
 * hwpx.js의 XML 도구를 kit로 받는다(순환 import를 피하려고 함수 묶음으로 전달).
 */
import { companyKeyOf } from './labels.js';

const EXAMPLE = /△|○{2,}|0{4}\.0{2}\.0{2}|(?:^|[^\d,.])0{3,}(?:[,.]0{3})*(?!\d)|^\s*0{1,3}(?:,0{3})+\s*$|\(줄\s*추가\s*가능\)|㈜0000/;
/** 서식의 예시 글('△△△사업 용역'·'00000사업 용역'·'(줄 추가 가능)')인가. 사업·성명 칸에만 쓴다. */
export const isExampleText = text => EXAMPLE.test(String(text ?? ''));

export function createForms(kit) {
  const { children, descendants, textOf, setCellText, setCellLines, setParaText, cellList, gridFor, cloneRows, dropLineLayout, paragraphsOf, normalizeLabel, charHeightOf } = kit;
  const attr = (node, name, fallback = 0) => Number(node?.getAttribute?.(name) ?? fallback) || fallback;
  const sizeOf = cell => children(cell, 'cellSz')[0];
  const rowSpanOf = cell => Number(children(cell, 'cellSpan')[0]?.getAttribute('rowSpan') || 1);
  const paraText = p => descendants(p, 't', true).map(n => n.textContent || '').join('');

  /** 칸에 들어갈 글의 예상 높이(HWP 단위). 한글은 글자 크기, 영문·숫자·기호는 0.55배 너비, 줄 간격 160%. */
  function estimateHeight(cell) {
    const margin = children(cell, 'cellMargin')[0];
    const inner = Math.max(1000, (attr(sizeOf(cell), 'width', 6000) - attr(margin, 'left', 141) - attr(margin, 'right', 141)) * 0.98);
    let total = 0;
    for (const p of paragraphsOf(cell)) {
      const run = descendants(p, 'run', true)[0], h = charHeightOf(run?.getAttribute('charPrIDRef')) || 1000;
      let used = 0, lines = 1;
      for (const ch of paraText(p)) {
        const w = /[.,:;'`!|]/.test(ch) ? h * 0.3 : ch === ' ' ? h * 0.35 : ch.charCodeAt(0) < 256 ? h * 0.55 : h;
        if (used + w > inner) { lines++; used = 0; }
        used += w;
      }
      total += lines * h * 1.6;
    }
    return Math.round(total + attr(margin, 'top', 141) + attr(margin, 'bottom', 141));
  }
  /** 행의 칸 높이를 내용에 맞춘다: 내용이 크면 키우고, 원래 높이가 필요 이상 크면 min(원래, minHeight)까지 줄인다. */
  function fitRow(table, tr, minHeight = 2400) {
    const cells = children(tr, 'tc').filter(c => rowSpanOf(c) === 1);
    if (!cells.length) return;
    const old = Math.max(...cells.map(c => attr(sizeOf(c), 'height', 0)));
    const need = Math.max(...cells.map(estimateHeight));
    const next = Math.max(need, Math.min(old, minHeight));
    if (next === old) return;
    for (const c of cells) sizeOf(c)?.setAttribute('height', String(next));
    const size = children(table, 'sz')[0];
    if (size) size.setAttribute('height', String(Math.max(0, attr(size, 'height', 0) + next - old)));
  }
  const addrRow = cell => Number(children(cell, 'cellAddr')[0]?.getAttribute('rowAddr'));

  /** 쓰지 않은 행을 지운다(아래 행 주소를 당긴다). 병합이 걸친 행은 그대로 둔다. 지운 행 수. */
  function removeRows(table, grid, indices) {
    const cells = cellList(grid), trs = children(table, 'tr');
    if (!cells || !indices.length) return 0;
    let removed = 0;
    for (const r of [...new Set(indices)].sort((a, b) => b - a)) {
      const tr = trs[r], first = grid[r]?.[0];
      if (!tr || !first) continue;
      const a = addrRow(first);
      if (cells.some(o => (o.addr.row < a && o.addr.row + o.rowSpan > a) || (o.addr.row === a && o.rowSpan > 1))) continue;
      const height = Math.max(0, ...grid[r].map(c => attr(sizeOf(c), 'height', 0)));
      for (const o of cells) if (o.addr.row > a && o.cell.parentNode) { const ad = children(o.cell, 'cellAddr')[0]; ad.setAttribute('rowAddr', String(Number(ad.getAttribute('rowAddr')) - 1)); }
      tr.parentNode.removeChild(tr);
      const count = Number(table.getAttribute('rowCnt')); if (count) table.setAttribute('rowCnt', String(count - 1));
      const size = children(table, 'sz')[0]; if (size && height) size.setAttribute('height', String(Math.max(0, attr(size, 'height', 0) - height)));
      removed++;
    }
    return removed;
  }

  // ───── 서식9 개인정보 수집·이용 동의서 ─────
  const norm = text => normalizeLabel(text);
  /** 소속·직위·성명·휴대전화·E-mail·동의·서명 머리글이 있는 표인가. 머리글 행 번호(물리)를 돌려준다. */
  function consentHeader(grid) {
    for (let r = 0; r < grid.length; r++) {
      const labels = grid[r].map(c => norm(textOf(c)));
      if (labels.some(t => t === '성명') && labels.some(t => /휴대전화|휴대폰/.test(t)) && labels.some(t => /^e?mail$|이메일/.test(t))) return r;
    }
    return -1;
  }
  const isConsentTable = grid => consentHeader(grid) >= 0;
  const CONSENT = { dept: /^소속$/, position: /^직위$|^직급$/, name: /^성명$/, phone: /휴대전화|휴대폰/, email: /^e?mail$|이메일/, consent: /동의/, sign: /^서명/ };
  /**
   * 동의서 표: 인원마다 한 줄(소속·직위·성명·휴대전화·E-mail), 동의함 칸은 ■로 체크, 서명은 비운다.
   * people: [{id, department, position, name, phone, email}]. 반환 {rows, filled}; setValue(cell, text, field, id)는 쓰기·기록을 맡는다.
   */
  function fillConsent(table, people, { setValue, projectName, year, onMissing }) {
    let grid = gridFor(table);
    const head = consentHeader(grid), cells = cellList(grid);
    if (!cells) return { filled: 0 };
    const headRow = addrRow(grid[head][0]);
    const cols = {};
    for (const o of cells.filter(x => x.addr.row === headRow)) for (const [key, re] of Object.entries(CONSENT)) if (!cols[key] && re.test(norm(o.text))) cols[key] = o.addr.col;
    const dataRows = () => grid.map((_, r) => r).filter(r => addrRow(grid[r][0]) > headRow && grid[r].some(c => addrRowCol(c) === cols.consent && /동의/.test(textOf(c))));
    const addrRowCol = c => Number(children(c, 'cellAddr')[0]?.getAttribute('colAddr'));
    let rows = dataRows();
    if (rows.length && people.length > rows.length) {
      const last = rows.at(-1);
      if (cloneRows(table, grid, last, Math.min(people.length - rows.length, 40), new Set())) { grid = gridFor(table); rows = dataRows(); }
    }
    const at = (r, col) => grid[r].find(c => addrRowCol(c) === col) || null;
    let filled = 0;
    people.slice(0, rows.length).forEach((person, i) => {
      const r = rows[i];
      const put = (key, value, field) => { const cell = cols[key] !== undefined ? at(r, cols[key]) : null; if (!cell) return; setValue(cell, value || '', field, person.id); if (!value) onMissing?.(person.id, field); };
      put('dept', person.department || person.company, 'department');
      put('position', person.position, 'position');
      put('name', person.name, 'name');
      put('phone', person.phone, 'phone');
      put('email', person.email, 'email');
      const consent = cols.consent !== undefined ? at(r, cols.consent) : null;
      if (consent) {
        const now = textOf(consent), next = now.replace(/□(\s*동의\s*함)/, '■$1');
        // 줄 구성(문단·런)은 그대로 두고 글만 바꾼다. 서명 칸은 건드리지 않는다.
        setParaText(paragraphsOf(consent)[0], next); dropLineLayout(consent); setValue(consent, null, 'consent', person.id, next);
      }
      filled++;
    });
    // 입찰공고명 칸
    if (projectName) for (const o of cellList(grid)) if (norm(o.text) === '입찰공고명') {
      const target = cellList(grid).find(x => x.addr.row === o.addr.row && x.addr.col === o.addr.col + o.colSpan);
      if (target) setValue(target.cell, projectName, 'projectName', 'form');
    }
    // 날짜줄: 연도가 이미 있으면 그대로 둔다.
    for (const p of descendants(table, 'p', true)) {
      const t = paraText(p).trim();
      if (/^년\s+월\s+일$/.test(t) || /^\s*년\s*월\s*일\s*$/.test(t)) { setParaText(p, `${year}년   월   일`); }
    }
    return { filled, rows: rows.length };
  }

  // ───── 서식5 참여인력 이력사항(사람마다 한 쪽) ─────
  const hasLabels = (grid, labels) => { const t = grid.flat().map(c => norm(textOf(c))); return labels.every(l => t.some(x => x === l || x.startsWith(l))); };
  // 개인별 이력 서식: (참여구분·성명·인력구분·참여율) 또는 (성명·소속·직책·연령 + 참여임무·근무경력·자격증·학력 중 둘 이상).
  const isPersonHeader = grid => {
    if (grid.length > 12 || !hasLabels(grid, ['성명', '소속', '직책', '연령'])) return false;
    // 명부의 머리글 줄이 아니라 '라벨 옆이 빈 값 칸'인 양식 꼴이어야 한다.
    const row = grid.find(r => r.some(c => norm(textOf(c)) === '성명'));
    const at = row ? row.findIndex(c => norm(textOf(c)) === '성명') : -1;
    if (at < 0 || !row[at + 1] || norm(textOf(row[at + 1]))) return false;
    const t = grid.flat().map(c => norm(textOf(c)));
    return [/참여임무$/, /^해당분야근무경력/, /^자격증/, /^학력/].filter(re => t.some(x => re.test(x))).length >= 2;
  };
  const isResumeHeader = grid => hasLabels(grid, ['참여구분', '성명', '인력구분', '참여율']) || isPersonHeader(grid);
  const careerHeaderRow = grid => grid.findIndex(row => row.length >= 4 && hasLabels([row], ['사업명', '담당업무', '발주처']) && row.some(c => /^참여기간/.test(norm(textOf(c)))));
  /** 인적사항과 경력 표가 한 표로 이어진 서식(경력 머리글 행이 표 안에 있다). */
  const isCombinedResume = grid => isPersonHeader(grid) && careerHeaderRow(grid) > 1;
  const isCareerTable = grid => grid.length >= 2 && hasLabels(grid, ['담당업무', '발주처', '비고']) && /^경\s*력$|^경력$/.test(norm(textOf(grid[0][0]))) ;

  const GRADUATE = /석사|박사|대학원|master|ph\.?d/i;
  /** '계약체결일 ~ 2027.1.31.' → '계약체결일 ~27.1.31' (연도 두 자리, 끝 점 없음). */
  /** '계약체결일 ~ 2027.1.31.' → ['계약체결일 ~', '2027.1.31.'], '2027.1.1. ~ 2027.12.31.' → ['2027.1.1.~', '2027.12.31.'] (두 줄, 연도 4자리). */
  const periodLines = text => { const t = String(text || '').trim(); const m = /^(.*?)\s*~\s*(.+)$/.exec(t); return m && m[1] ? [`${m[1]}${/^계약체결일$/.test(m[1]) ? ' ~' : '~'}`, m[2]] : t ? [t] : []; };
  const educationLine = (person, withDegree = true) => {
    const school = String(person.educationSchool || '').trim(), major = String(person.educationMajor || '').trim(), degree = String(person.educationDegree || '').trim();
    if (!school) return '';
    return `${[school, major && `${major} 전공`].filter(Boolean).join(' ')}${withDegree && degree ? ` (${degree})` : ''}`;
  };
  const trHeight = tr => Math.max(0, ...children(tr, 'tc').filter(c => rowSpanOf(c) === 1).map(c => attr(sizeOf(c), 'height', 0)));
  function resetTableHeight(table) {
    const size = children(table, 'sz')[0];
    if (size) size.setAttribute('height', String(children(table, 'tr').reduce((sum, tr) => sum + trHeight(tr), 0)));
  }
  const topParagraphs = doc => children(doc.documentElement, 'p');
  const tablesIn = p => descendants(p, 'tbl');

  /**
   * 참여인력 이력사항(별지 서식5): 사람마다 블록(제목·인적사항 표·경력 표·안내문)을 복제해 한 쪽씩 채운다.
   * 블록은 '(별지 서식5' 문단(쪽 나눔)부터 다음 쪽 나눔 문단 앞까지. 경력 표는 내용 높이로 줄이고 한 쪽을 넘지 않게 행 수를 제한한다.
   * people: [{id,name,department,position,age,educationSchool,educationMajor,educationDegree,tenureText,certificates,participation,rate,role,projects:[{name,period,role,client}]}]
   */
  function fillResumes(doc, people, { emit, period = '', onMissing }) {
    if (!people.length) return { blocks: 0 };
    const paras = topParagraphs(doc);
    let i1 = -1, i2 = -1;
    paras.forEach((p, i) => { for (const t of tablesIn(p)) { const g = gridFor(t); if (i1 < 0 && isResumeHeader(g)) { i1 = i; if (isCombinedResume(g)) i2 = i; } else if (i1 >= 0 && i2 < 0 && i >= i1 && isCareerTable(g)) i2 = i; } });
    if (i1 < 0 || i2 < 0) return { blocks: 0 };
    const isTitle = j => /^\s*[\[［]\s*(?:별지|서식)/.test(paraText(paras[j]));
    let start = i1, titled = false;
    // 바로 앞의 '[별지 N호 서식]' 제목 문단부터 한 블록(앞쪽에 쪽 나눔이 없어도 서식만 복제한다). 없으면 가까운 앞 쪽 나눔 문단부터.
    for (let j = i1; j >= Math.max(0, i1 - 3); j--) if (isTitle(j)) { start = j; titled = true; break; }
    if (!titled) for (let j = i1; j >= 0; j--) if (paras[j].getAttribute('pageBreak') === '1') { start = j; break; }
    let end = paras.length; for (let k = i2 + 1; k < paras.length; k++) if (paras[k].getAttribute('pageBreak') === '1' || isTitle(k)) { end = k; break; }
    if (end === paras.length) end = Math.min(paras.length, i2 + 4); // 쪽 나눔이 없으면 경력 표 뒤 안내 문단까지만 블록으로 본다
    // '(사업총괄책임자)'·'PM에 한하여 기재' 서식은 사업책임자 한 명만 쓴다.
    const blockText = paras.slice(start, end).map(p => descendants(p, 't').map(n => n.textContent || '').join('')).join(' ');
    if (/사업\s*총괄\s*책임자\s*\)|PM\s*\)?\s*에\s*한하여\s*기재/.test(blockText)) people = [people.find(x => /PM|책임/.test(String(x.participation || ''))) || people[0]];
    const original = paras.slice(start, end), anchor = paras[end] || null;
    // 문단·표 번호가 겹치지 않게 복제본에 새 번호를 준다.
    let maxId = 0; for (const node of [...descendants(doc.documentElement, 'p'), ...descendants(doc.documentElement, 'tbl')]) maxId = Math.max(maxId, Number(node.getAttribute('id')) || 0);
    const blocks = [original];
    for (let n = 1; n < people.length; n++) {
      const copy = original.map(node => node.cloneNode(true));
      if (titled && copy[0] && copy[0].getAttribute('pageBreak') !== '1') copy[0].setAttribute('pageBreak', '1');
      for (const node of copy) for (const x of [node, ...descendants(node, 'p'), ...descendants(node, 'tbl')]) if (x.getAttribute?.('id')) x.setAttribute('id', String(++maxId));
      for (const node of copy) original[0].parentNode.insertBefore(node, anchor);
      blocks.push(copy);
    }
    const pageH = 84188, usable = (() => { const pr = descendants(doc.documentElement, 'pagePr')[0], m = children(pr || doc.documentElement, 'margin')[0]; return pr ? attr(pr, 'height', pageH) - attr(m, 'top', 4251) - attr(m, 'bottom', 4251) : pageH - 8500; })();
    people.forEach((person, k) => {
      const nodes = blocks[k], tables = nodes.flatMap(tablesIn);
      const t1 = tables.find(t => isResumeHeader(gridFor(t))), t2 = tables.find(t => isCareerTable(gridFor(t))) || (t1 && isCombinedResume(gridFor(t1)) ? t1 : null);
      if (t1) fillResumeHeader(t1, person, { emit, period, onMissing });
      if (t2) fillCareer(t2, person, { emit, onMissing, budget: (usable * 0.86 - fixedHeight(nodes, t2) * 1.1) / 1.12 });
    });
    return { blocks: people.length };
  }
  /** 블록에서 경력 표 데이터 행을 뺀 나머지(문단·인적사항 표·경력 표 머리글)의 대략적 높이. */
  function fixedHeight(nodes, careerTable) {
    let total = 0;
    for (const p of nodes) {
      const all = tablesIn(p), tbls = all.filter(t => { for (let n = t.parentNode; n && n !== p; n = n.parentNode) if (n.nodeType === 1 && (n.localName || String(n.nodeName).split(':').pop()) === 'tbl') return false; return true; });
      if (!tbls.length) { const h = charHeightOf(descendants(p, 'run', true)[0]?.getAttribute('charPrIDRef')) || 1000; total += Math.ceil(paraText(p).length * h * 0.6 / 47000 + 0.001) * h * 1.7 || h * 1.7; continue; }
      for (const t of tbls) {
        if (t === careerTable) total += children(t, 'tr').slice(0, Math.max(2, careerHeaderRow(gridFor(t)) + 1)).reduce((sum, tr) => sum + trHeight(tr), 0);
        else total += attr(children(t, 'sz')[0], 'height', 0);
      }
    }
    return total;
  }
  function fillResumeHeader(table, person, { emit, period, onMissing }) {
    const grid = gridFor(table), items = cellList(grid);
    if (!items) return;
    const labelCell = label => items.find(o => norm(o.text) === norm(label));
    const valueCell = label => { const l = labelCell(label); return l ? items.find(o => o.addr.row === l.addr.row && o.addr.col === l.addr.col + l.colSpan)?.cell : null; };
    const simple = !labelCell('참여구분');
    // 값이 없으면 빈 칸으로 두되, 서식이 미리 넣어 둔 빈 괄호 같은 틀은 그대로 둔다.
    const put = (label, text, field) => {
      const cell = valueCell(label); if (!cell) return;
      if (!text && /^[\s()（）\[\]]*$/.test(textOf(cell)) && textOf(cell).trim()) { onMissing?.(person.id, field); return; }
      setCellText(cell, text || ''); emit(cell, field, person.id); if (!text) onMissing?.(person.id, field);
    };
    const putDuty = text => { const l = items.find(o => /참여임무$/.test(norm(o.text))); if (l) put(l.text, text, 'participation'); };
    put('참여구분', person.participation, 'participation');
    put('성명', person.name, 'name');
    put('소속', simple ? person.company || person.department : person.department || person.company, 'department');
    put('직책', person.position, 'position');
    put('연령', Number.isFinite(person.age) ? (simple ? `만 ${person.age} 세` : `만 ${person.age}세`) : '', 'age');
    if (simple) putDuty(person.division || person.role || '');
    put('해당분야근무경력', person.tenureText, 'careerYears');
    put('자격증', Array.isArray(person.certificates) ? person.certificates.join(', ') : person.certificates, 'certificates');
    put('인력구분', '내부직원', 'employmentType');
    { const l = items.find(o => /^본사업참여여부/.test(norm(o.text))); if (l) put(l.text, '참여', 'participation'); }
    if (simple) {
      const cell = valueCell('사업참여기간'), lines = periodLines(period);
      if (cell && lines.length) { setCellLines(cell, lines); emit(cell, 'participationPeriod', person.id); } else put('사업참여기간', '', 'participationPeriod');
    } else put('사업참여기간', period, 'participationPeriod');
    put('참여율', `${Number(person.rate) > 0 ? Number(person.rate) : 100}%`, 'rate');
    // 학력: 학사 이하는 대학교 줄, 석·박사는 대학원 줄(학부 정보는 명부에 없어 비운다). 지도교수 줄은 대표·PM의 석·박사에만 둔다.
    const line = simple ? educationLine(person, false) : educationLine(person), graduate = GRADUATE.test(String(person.educationDegree || ''));
    const univ = items.find(o => (/대학교/.test(norm(o.text)) || /^대학전공$/.test(norm(o.text))) && !/대학원/.test(norm(o.text))), grad = items.find(o => /대학원/.test(norm(o.text)));
    const write = (item, ...texts) => {
      const ps = paragraphsOf(item.cell);
      texts.forEach((t, i) => { if (ps[i]) setParaText(ps[i], t); });
      for (const p of ps.slice(texts.length)) setParaText(p, '');
      dropLineLayout(item.cell);
    };
    if (univ) { write(univ, graduate ? '' : line); emit(univ.cell, 'education', person.id); if (!line) onMissing?.(person.id, 'education'); }
    if (grad) {
      const lead = /PM|대표/.test(String(person.participation || '')) && graduate;
      write(grad, graduate ? line : '', lead ? '*지도교수 : ' : '');
      emit(grad.cell, 'educationGraduate', person.id);
    }
  }
  function fillCareer(table, person, { emit, onMissing, budget }) {
    let grid = gridFor(table);
    const cells = cellList(grid);
    if (!cells) return;
    // 머리글 행(사업명·참여기간·담당업무·발주처) 다음이 데이터 행. 보통은 '경력' 제목 행 다음의 둘째 행이고, 인적사항과 한 표인 서식은 더 아래에 있다. 여러 빈 행은 첫 줄만 남기고 지운다.
    const headIdx = Math.max(1, careerHeaderRow(grid)), dataIdx = headIdx + 1;
    { const blankRow = r => r.every(c => !textOf(c).trim() || isExampleText(textOf(c))); const extra = []; for (let r = dataIdx + 1; r < grid.length && blankRow(grid[r]); r++) extra.push(r); if (extra.length && removeRows(table, grid, extra)) grid = gridFor(table); }
    // 머리글 글로 열 → 값 대응(열 주소 기준). 알 수 없으면 사업명·기간·업무·발주처·비고 순서.
    const fieldOf = new Map();
    for (const c of grid[headIdx] || []) {
      const label = norm(textOf(c)), col = Number(children(c, 'cellAddr')[0]?.getAttribute('colAddr'));
      fieldOf.set(col, /^사업명|^용역명|^과업명/.test(label) ? 'name' : /^참여기간|^투입기간|^사업기간/.test(label) ? 'period' : /^담당업무|^참여업무|^역할/.test(label) ? 'role' : /^발주처|^발주기관|^수요기관/.test(label) ? 'client' : /^비고/.test(label) ? 'remark' : '');
    }
    if (![...fieldOf.values()].includes('name')) ['name', 'period', 'role', 'client', 'remark'].forEach((f, i) => fieldOf.set(i, f));
    const projects = (person.projects || []).filter(p => p?.name);
    // 인적사항과 한 표인 서식은 원래 빈 경력 칸의 높이가 곧 쓸 수 있는 공간이다.
    if (headIdx > 1) budget = trHeight(children(table, 'tr')[dataIdx]);
    // 데이터 행은 내용 높이(두 줄 기준)로 줄이고 표 높이를 다시 맞춘다.
    for (const c of grid[dataIdx]) sizeOf(c)?.setAttribute('height', '2400');
    resetTableHeight(table);
    const want = Math.max(1, Math.min(projects.length, 12));
    if (want > 1 && cloneRows(table, grid, dataIdx, want - 1, new Set())) grid = gridFor(table);
    const trs = children(table, 'tr'), dataTrs = trs.slice(dataIdx);
    const colOf = c => Number(children(c, 'cellAddr')[0]?.getAttribute('colAddr'));
    let used = 0, filled = 0;
    dataTrs.forEach((tr, i) => {
      const p = projects[i], tcs = children(tr, 'tc');
      if (!p) return;
      const values = { name: p.name, period: p.period, role: p.role, client: p.client, remark: '' };
      tcs.forEach(tc => {
        const kind = fieldOf.get(colOf(tc)) || '';
        let v = String(values[kind] ?? '').slice(0, 80);
        // 기간은 '2021.04 ~ 2022.11'. 칸이 좁아 두 줄이 되면 공백 없이 '2021.04~2022.11'.
        if (kind === 'period' && / ~ /.test(v)) {
          const h = charHeightOf(descendants(tc, 'run', true)[0]?.getAttribute('charPrIDRef')) || 1000, m = children(tc, 'cellMargin')[0];
          const inner = attr(sizeOf(tc), 'width', 8000) - attr(m, 'left', 141) - attr(m, 'right', 141);
          if ([...v].reduce((sum, ch) => sum + (ch === '.' ? 0.3 : ch === ' ' ? 0.35 : 0.55) * h * 0.78, 0) > inner * 0.96) v = v.replace(/ ~ /g, '~');
        }
        setCellText(tc, v); emit(tc, kind === 'period' ? 'careerPeriod' : 'career', person.id);
      });
      fitRow(table, tr, 2400);
      used += trHeight(tr); filled++;
    });
    // 한 쪽을 넘지 않도록 넘치는 행을 지운다(본 과업과 가까운 순으로 앞에 있다).
    const rowsNow = children(table, 'tr').slice(dataIdx);
    let height = rowsNow.reduce((sum, tr) => sum + trHeight(tr), 0);
    if (height > budget && rowsNow.length > 1) {
      const g2 = gridFor(table), drop = [];
      for (let r = g2.length - 1; r > dataIdx && height > budget; r--) { height -= trHeight(children(table, 'tr')[r]); drop.push(r); }
      removeRows(table, g2, drop);
    }
    resetTableHeight(table);
    if (!projects.length) onMissing?.(person.id, 'career');
    return { filled, used };
  }
  // ───── 별지 2호 제안 개요 · 별지 3호 참여업체 일반현황 ─────
  const itemAt = (items, row, col) => items.find(o => o.addr.row <= row && row < o.addr.row + o.rowSpan && o.addr.col <= col && col < o.addr.col + o.colSpan);
  const valueRight = (items, label) => itemAt(items, label.addr.row, label.addr.col + label.colSpan);
  const labelOf = (items, re) => items.find(o => re.test(norm(o.text)));
  const isOverviewTable = grid => { const t = grid.flat().map(c => norm(textOf(c))); return t.some(x => x === '사업기간') && t.some(x => /^총참여자/.test(x)) && t.some(x => /년월일부터/.test(x)); };
  /** 사업기간 틀('  년  월  일부터  년  월  일까지')에 날짜를, 총 참여자 '내 부 :  명'에 인원을 넣는다. period: '2027.1.1. ~ 2027.12.31.' 또는 '계약체결일 ~ 2027.1.31.' */
  function fillOverview(table, { period, internal, done }) {
    const items = cellList(gridFor(table)); if (!items) return 0;
    let n = 0;
    const dates = [...String(period || '').matchAll(/(\d{4})\.(\d{1,2})\.(\d{1,2})/g)].map(m => `${m[1]}년 ${Number(m[2])}월 ${Number(m[3])}일`);
    const start = /^\s*계약\s*체결일/.test(period || '') ? '계약체결일' : dates.length > 1 ? dates[0] : '';
    const end = dates.length > 1 ? dates.at(-1) : dates[0] || '';
    const slot = items.find(o => /년월일부터/.test(norm(o.text)));
    if (slot && end && start) { setCellText(slot.cell, `${start}부터 ${end}까지`); done(slot.cell, 'participationPeriod'); n++; }
    const total = items.find(o => /^총참여자/.test(norm(o.text))), box = total && valueRight(items, total);
    if (box && internal > 0) {
      for (const p of descendants(box.cell, 'p', true)) if (/^내\s*부/.test(paraText(p).trim())) { setParaText(p, `내 부 : ${internal}명`); done(box.cell, 'name'); n++; break; }
    }
    return n;
  }
  const isGeneralTable = grid => { const t = grid.flat().map(c => norm(textOf(c))); return ['업체명', '대표자', '인력현황'].every(l => t.some(x => x === l || x.startsWith(l))) && t.some(x => /^설립년도/.test(x)); };
  /** 업체명·대표자·인력현황, 연도별 주요 수주실적(그해 대표 2~3건). 설립년도·재무는 데이터가 없어 비워 두고 onMissing으로 알린다. */
  function fillGeneral(table, { company, ceo, headcount, byYear, onMissing, onWrote, done }) {
    const items = cellList(gridFor(table)); if (!items) return 0;
    let n = 0;
    const put = (re, text, key) => { const l = labelOf(items, re), v = l && valueRight(items, l); if (!v || !text || norm(v.text)) return; setCellText(v.cell, text); done(v.cell, 'name'); n++; onWrote?.(key); };
    put(/^업체명/, company, 'company'); put(/^대표자/, ceo, 'ceo'); put(/^인력현황/, headcount ? `재직 ${headcount}명` : '', 'headcount');
    for (const y of items.filter(o => /^20\d\d$/.test(norm(o.text)) && o.addr.col > 0)) {
      const list = byYear?.[norm(y.text)] || [], v = valueRight(items, y);
      if (!v || !list.length || norm(v.text) || !/수주실적/.test(norm(items.filter(o => o.addr.col === 0 && o.addr.row <= y.addr.row && y.addr.row < o.addr.row + o.rowSpan).map(o => o.text).join('')))) continue;
      setCellLines(v.cell, list.slice(0, 3)); done(v.cell, 'name'); n++;
    }
    // 설립년도(라벨 아래 줄)·재무 칸이 비어 있을 때만 "확인할 것"으로 알린다.
    const founded = labelOf(items, /^설립년도/);
    const below = founded ? items.filter(o => o.addr.row === founded.addr.row + founded.rowSpan && o.addr.col > 0) : [];
    if (!below.length || below.some(o => !norm(o.text))) onMissing?.('company', 'founded');
    const finance = items.filter(o => /^20\d\d$/.test(norm(o.text)) && o.addr.col > 0 && !/수주실적/.test(norm(items.filter(x => x.addr.col === 0 && x.addr.row <= o.addr.row && o.addr.row < x.addr.row + x.rowSpan).map(x => x.text).join(''))));
    if (!finance.length || finance.some(o => { const v = valueRight(items, o); return v && !norm(v.text); })) onMissing?.('company', 'finance');
    return n;
  }

  // ───── 카드식 업체 서식(일반현황·현황조사서 등) 공통 채우기 (ROUND 7) ─────
  const NO_DATA_KEYS = new Set(['founded', 'corpNo', 'bizNo', 'bizField', 'capital', 'homepage', 'history']);
  const CONTACT_KEYS = new Set(['address', 'phone', 'fax', 'email']);
  const FRAME_ONLY = /^[\s년월일~～∼\-부터까지()（）개월]+$/;
  /** 비어 있는 사업기간 틀('  년  월 ～  년  월 (  년  개월)', '  년  월  일부터  년  월  일까지')에 날짜를 채운다. */
  function periodFrame(frame, period) {
    const ds = [...String(period || '').matchAll(/((?:19|20)\d{2})[.\-/]\s*(\d{1,2})(?:[.\-/]\s*(\d{1,2}))?/g)].map(m => ({ y: +m[1], m: +m[2], d: m[3] ? +m[3] : 0 }));
    const t = norm(frame);
    // 시작이 '계약체결일'이고 끝 날짜만 있으면 시작은 글로 적는다.
    if (ds.length === 1 && /^\s*계약\s*체결일/.test(period || '')) { const e = ds[0]; return /개월/.test(t) && !/일/.test(t.replace('개월', '')) ? `계약체결일 ～ ${e.y}년 ${e.m}월` : `계약체결일부터 ${e.y}년 ${e.m}월 ${e.d || 1}일까지`; }
    if (ds.length < 2) return '';
    const [a, b] = [ds[0], ds.at(-1)];
    const months = Math.max(1, (b.y - a.y) * 12 + (b.m - a.m) + (a.d && b.d && b.d >= a.d - 1 ? 1 : 1));
    if (/개월/.test(t) && !/일/.test(t.replace('개월', ''))) return `${a.y}년 ${a.m}월 ～ ${b.y}년 ${b.m}월 (${/년개월/.test(t) ? `${Math.floor(months / 12)}년 ${months % 12}개월` : `${months}개월`})`;
    if (/일부터/.test(t) || (t.match(/일/g) || []).length >= 2) return `${a.y}년 ${a.m}월 ${a.d || 1}일부터 ${b.y}년 ${b.m}월 ${b.d || 1}일까지`;
    return '';
  }
  /** 업체 일반현황류 서식인가: 업체명·대표자·법인등록번호·사업자등록번호·직원수 중 3개 이상. 조직도·인력 표로 오인하지 않는 데 쓴다. */
  const isCompanyForm = grid => ['companyName', 'ceo', 'corpNo', 'bizNo', 'headcount'].filter(k => grid.flat().some(c => companyKeyOf(textOf(c)) === k)).length >= 3;
  /** 라벨(업체명·대표자·인력현황·사업명·사업기간 등) 옆 빈 칸에 값을 넣는다. 값이 없는 업체 정보는 onMissing(key)로 알린다. */
  function fillCompanyForm(table, { company, ceo, headcount, projectName, period, allowProject, onMissing, onWrote, done }) {
    const items = cellList(gridFor(table)); if (!items) return 0;
    const keyOfItem = o => companyKeyOf(o.text);
    const keys = items.map(keyOfItem).filter(Boolean);
    const companyForm = ['companyName', 'ceo', 'corpNo', 'bizNo', 'headcount'].filter(k => keys.includes(k)).length >= 3;
    let n = 0; const seen = new Set();
    for (const o of items) {
      const key = keyOfItem(o); if (!key) continue;
      const v = valueRight(items, o); if (!v || v === o) continue;
      const blank = !norm(v.text), frame = !blank && FRAME_ONLY.test(v.text) && !/\d/.test(v.text);
      if (!blank && !frame) continue;
      const put = (text, field = 'name') => { setCellText(v.cell, text); done(v.cell, field); n++; onWrote?.(key); };
      if (key === 'companyName' && blank && company) { if (norm(o.text) === norm('업체명영문')) continue; put(company); continue; }
      if (key === 'ceo' && blank) { if (ceo) put(ceo); else if (!seen.has(key)) { seen.add(key); onMissing?.('company', 'ceo'); } continue; }
      if (key === 'headcount' && blank) { if (headcount) put(`재직 ${headcount}명`); continue; }
      if (key === 'projectName' && blank && allowProject && projectName) { put(projectName); continue; }
      if (key === 'projectPeriod' && allowProject) { const text = periodFrame(frame ? v.text : '', period); if (text && (frame || blank)) put(text, 'period'); continue; }
      if ((blank || frame) && !seen.has(key) && (NO_DATA_KEYS.has(key) || (CONTACT_KEYS.has(key) && companyForm))) { seen.add(key); onMissing?.('company', 'co:' + key); }
    }
    // 한 칸 안의 '업체명 :'·'대표자 : (인)' 같은 줄 안 라벨(사용인감계·위임장 아래쪽 등). 뒤가 비어 있을 때만 값을 이어 쓴다.
    for (const p of descendants(table, 'p', true)) {
      const t = paraText(p), m = /^(\s*[^:：\d]{1,12}?)\s*([:：])\s*((?:\(\s*인\s*\)|\(\s*서명\s*\)|\(\s*날인\s*\)|㊞)?)\s*$/.exec(t);
      if (!m) continue;
      const key = companyKeyOf(m[1]); if (key !== 'companyName' && key !== 'ceo') continue;
      const value = key === 'companyName' ? company : ceo; if (!value) continue;
      setParaText(p, `${m[1].trimEnd()} ${m[2]} ${value}${m[3] ? `  ${m[3]}` : ''}`); dropLineLayout(p.parentNode); n++; onWrote?.(key);
    }
    return n;
  }
  return { isCompanyForm, fillCompanyForm, isOverviewTable, fillOverview, isGeneralTable, fillGeneral, fitRow, removeRows, estimateHeight, isConsentTable, fillConsent, isResumeHeader, isCareerTable, fillResumes, norm, rowSpanOf };
}
