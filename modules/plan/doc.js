/**
 * 세부계획안(HWPX) 본문을 문단 단위로 다룬다.
 * - planUnits: 글이 있는 문단을 순서대로 뽑는다(표 안 문단은 표·행·열 위치를 붙인다).
 * - applyPlan: 문단 글만 바꾼다. 글자 모양(굵은 라벨 '❍ 목적 :' 등)은 바꾸지 않은 앞부분의 글자 모양을 그대로 두고,
 *   새로 쓴 부분은 그다음 글자 모양을 따른다. 표·그림·도형 같은 개체는 건드리지 않는다.
 * - 쓴 뒤 다시 읽어 바꾼 글이 그대로인지, 깨진 글자(U+FFFD·제어문자)가 없는지 검사한다.
 */
import { XMLSerializer } from '@xmldom/xmldom';
import { strToU8, zipSync } from 'fflate';
import { readHwpxArchive, xmlTools } from '../rfp/hwpx.js';

const { parseXml, children, descendants, localName } = xmlTools;
export const PLAN_LIMITS = Object.freeze({ units: 3000, chunkChars: 3800, chunkUnits: 40, textChars: 1200 });
const BROKEN = /[�\u0000-\u0008\u000B\u000C\u000E-\u001F]/;
const HEADING = /^\s*(?:[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ]\b|[A-Z]\d+\s*[.．]|\d+\s*[.．]\s*\S|[□■❍○◎●▣◆◇]\s*\S)/;

const runsOf = p => children(p, 'run');
const segmentsOf = p => runsOf(p).flatMap(run => children(run, 't'));
const paraText = p => segmentsOf(p).map(t => t.textContent || '').join('');
/** 표·그림 같은 개체를 품은 문단은 글만 있는 문단이 아니다(개체 안 문단은 따로 다룬다). */
const hasObject = p => runsOf(p).some(run => children(run).some(c => !['t', 'secPr', 'ctrl'].includes(localName(c))));

function cellOf(p) {
  let node = p.parentNode, cell = null, depth = 0;
  while (node && localName(node) !== 'sec') {
    if (!cell && localName(node) === 'tc') cell = node;
    if (localName(node) === 'tbl') depth++;
    node = node.parentNode;
  }
  if (!cell) return null;
  const addr = children(cell, 'cellAddr')[0];
  return { row: Number(addr?.getAttribute('rowAddr') ?? 0), col: Number(addr?.getAttribute('colAddr') ?? 0), depth };
}

function sectionDocs(input, fileName) {
  const archive = readHwpxArchive(input, { fileName });
  return { archive, docs: archive.sections.map(name => ({ name, doc: parseXml(archive.files.get(name)) })) };
}

/** 글이 있는 문단 목록. id는 '구역:문단순번'(문서 안 모든 hp:p 순서). */
export function planUnits(input, { fileName = '세부계획안.hwpx' } = {}) {
  const { docs } = sectionDocs(input, fileName);
  const units = [];
  docs.forEach(({ doc }, s) => {
    const tables = descendants(doc, 'tbl');
    descendants(doc, 'p').forEach((p, i) => {
      if (hasObject(p)) return;
      const text = paraText(p).replace(/\s+/g, ' ').trim();
      if (!text || /^[\s\p{P}\p{S}\d]*$/u.test(text) && text.length < 3) return;
      const cell = cellOf(p);
      let table = null;
      if (cell) { let n = p.parentNode; while (n && localName(n) !== 'tbl') n = n.parentNode; table = tables.indexOf(n) + 1; }
      units.push({ id: `${s}:${i}`, text: text.slice(0, PLAN_LIMITS.textChars), ...(cell ? { table, row: cell.row, col: cell.col } : {}) });
    });
  });
  if (units.length > PLAN_LIMITS.units) throw new Error(`문단이 너무 많습니다(${units.length}개). 문서를 나눠 주세요.`);
  return units;
}

/** 머리 문단(Ⅰ, A1., ❍ 목적 …)에서 끊기를 선호하며 Claude 한 번에 보낼 묶음으로 나눈다. */
export function chunkUnits(units, { chars = PLAN_LIMITS.chunkChars, count = PLAN_LIMITS.chunkUnits } = {}) {
  const chunks = []; let cur = [], size = 0;
  for (const u of units) {
    const full = cur.length >= count || size + u.text.length > chars;
    const niceCut = cur.length >= count * 0.5 && !u.table && /^\s*(?:[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ]|[A-Z]\d+\s*[.．])/.test(u.text);
    if (cur.length && (full || niceCut)) { chunks.push(cur); cur = []; size = 0; }
    cur.push(u); size += u.text.length;
  }
  if (cur.length) chunks.push(cur);
  return chunks;
}

/** 문서 뼈대(큰 제목·❍ 항목) — 각 묶음을 쓸 때 앞뒤 맥락으로 준다. */
export function outlineOf(units, max = 3000) {
  let out = '';
  for (const u of units) {
    if (u.table || u.text.length > 60 || !HEADING.test(u.text)) continue;
    const line = `${u.text}\n`; if (out.length + line.length > max) break; out += line;
  }
  return out;
}

/** 문단 p의 글을 value로. 원래 글과 같은 앞부분의 글자 모양은 그대로, 바뀐 뒷부분은 그 자리의 글자 모양으로. */
export function setParagraph(p, value) {
  const segs = segmentsOf(p);
  if (!segs.length) {
    const run = runsOf(p)[0]; if (!run) return false;
    const t = p.ownerDocument.createElementNS(run.namespaceURI, `${run.prefix || 'hp'}:t`); t.textContent = value; run.appendChild(t);
  } else {
    // 공통 앞부분(c글자)은 그대로 두고, c가 걸친 첫 조각(k)부터 새 글을 쓴다. 뒤 조각은 비운다.
    const texts = segs.map(t => t.textContent || ''), old = texts.join('');
    let c = 0; while (c < old.length && c < value.length && old[c] === value[c]) c++;
    const starts = []; let pos = 0; for (const t of texts) { starts.push(pos); pos += t.length; }
    let k = texts.findIndex((t, i) => starts[i] + t.length > c); if (k < 0) k = segs.length - 1;
    segs.forEach((t, i) => {
      if (i < k) return;
      if (i === k) t.textContent = texts[i].slice(0, Math.max(0, c - starts[i])) + value.slice(Math.max(c, starts[i]));
      else if (texts[i]) t.textContent = '';
    });
  }
  for (const ls of children(p, 'linesegarray')) p.removeChild(ls);
  return true;
}

/**
 * 새 글의 앞부분이 원래 글과 (빈칸 차이만 빼고) 같으면 그 부분은 원래 글자 그대로 쓴다.
 * 앞 들여쓰기 빈칸·라벨 사이 빈칸이 살아 있어야 라벨(굵게)과 본문(보통) 글자 모양 경계가 유지된다.
 */
export function alignToOriginal(old, value) {
  let i = 0, j = 0;
  while (i < old.length && j < value.length) {
    if (old[i] === value[j]) { i++; j++; } else if (/\s/.test(old[i])) i++; else if (/\s/.test(value[j])) j++; else break;
  }
  // 앞부분이 끝난 자리가 원래 글의 빈칸 앞이면 그 빈칸도 원래 것을 쓴다.
  while (i < old.length && /\s/.test(old[i]) && (j >= value.length || /\s/.test(value[j]))) { i++; if (j < value.length && /\s/.test(value[j])) j++; }
  return old.slice(0, i) + value.slice(j);
}
const clean = text => String(text ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').replace(new RegExp(BROKEN.source, 'g'), '').trim();

/**
 * replacements [{id, text}]를 적용한 뼈대 HWPX와 보고서. 같은 문단을 두 번 바꾸면 뒤 것을 쓴다.
 * 쓴 뒤 직렬화한 XML을 다시 읽어 검증한다. 검증에 실패하면 예외(파일을 내주지 않는다).
 */
export function applyPlan(input, replacements, { fileName = '세부계획안.hwpx' } = {}) {
  const { archive, docs } = sectionDocs(input, fileName);
  const wanted = new Map();
  for (const r of Array.isArray(replacements) ? replacements : []) {
    if (!r || typeof r.id !== 'string' || !/^\d+:\d+$/.test(r.id)) continue;
    const text = clean(r.text); if (text) wanted.set(r.id, text.slice(0, PLAN_LIMITS.textChars * 2));
  }
  const changed = [], skipped = [];
  docs.forEach(({ doc }, s) => {
    descendants(doc, 'p').forEach((p, i) => {
      const id = `${s}:${i}`, text = wanted.get(id); if (text === undefined) return;
      if (hasObject(p)) { skipped.push(id); return; }
      const before = paraText(p);
      if (before.replace(/\s+/g, ' ').trim() === text) return;
      // 원래 빈칸을 살려 쓴 글(written)이 실제로 문서에 들어가는 글이다. 검증도 이것과 비교한다.
      const written = alignToOriginal(before, text);
      if (setParagraph(p, written)) changed.push({ id, before: before.replace(/\s+/g, ' ').trim(), after: written.replace(/\s+/g, ' ').trim() }); else skipped.push(id);
    });
  });
  const serializer = new XMLSerializer(), outFiles = {};
  for (const name of ['mimetype', ...[...archive.files.keys()].filter(n => n !== 'mimetype')]) outFiles[name] = [archive.files.get(name), { level: name === 'mimetype' ? 0 : 6 }];
  docs.forEach(({ name, doc }) => { outFiles[name] = [strToU8(serializer.serializeToString(doc)), { level: 6 }]; });
  const bytes = zipSync(outFiles);
  // 재열기 검증: 바꾼 문단 글이 그대로이고 깨진 글자가 없는지.
  const check = sectionDocs(bytes, fileName).docs, byId = new Map();
  check.forEach(({ doc }, s) => descendants(doc, 'p').forEach((p, i) => byId.set(`${s}:${i}`, p)));
  for (const c of changed) {
    const got = paraText(byId.get(c.id) || { childNodes: [] }).replace(/\s+/g, ' ').trim();
    if (got !== c.after) throw new Error(`세부계획안 재열기 검증 실패(문단 ${c.id}): 쓴 글과 저장된 글이 다릅니다. 파일을 내려받지 않습니다.`);
    if (BROKEN.test(got)) throw new Error('세부계획안에 깨진 글자가 있어 내려받지 않습니다.');
  }
  return { bytes, report: { changed: changed.length, skipped: skipped.length, requested: wanted.size, samples: changed.slice(0, 60) } };
}
