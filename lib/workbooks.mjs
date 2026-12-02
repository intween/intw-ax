import ExcelJS from 'exceljs';
import yauzl from 'yauzl';
import { modelFor, rowLimit, validateRecord } from './records.mjs';
import { identifyPerformance } from './record-key.mjs';

export const workbookLimit = 3 * 1024 * 1024;
const expandedLimit = 40 * 1024 * 1024;

export class WorkbookError extends Error {}

function checkArchive(buffer) {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(buffer, { lazyEntries: true, strictFileNames: true, validateEntrySizes: true }, (error, zip) => {
      if (error) return reject(error);
      let total = 0;
      const names = new Set();
      function fail(error) {
        zip.close();
        reject(error);
      }
      zip.on('error', fail);
      zip.on('end', () => {
        if (names.has('[Content_Types].xml') && names.has('xl/workbook.xml')) resolve();
        else reject(new WorkbookError('Excel 통합 문서 형식을 확인해 주세요.'));
      });
      zip.on('entry', (entry) => {
        if (names.size >= 500 || names.has(entry.fileName) || entry.uncompressedSize > expandedLimit
          || entry.compressedSize > workbookLimit || entry.generalPurposeBitFlag & 1) {
          return fail(new WorkbookError('통합 문서 구조 또는 압축 크기를 확인해 주세요.'));
        }
        names.add(entry.fileName);
        if (entry.fileName.endsWith('/')) return zip.readEntry();
        zip.openReadStream(entry, (streamError, stream) => {
          if (streamError) return fail(streamError);
          stream.on('data', (chunk) => {
            total += chunk.length;
            if (total > expandedLimit) stream.destroy(new WorkbookError('통합 문서의 압축 해제 크기가 너무 큽니다.'));
          });
          stream.on('error', fail);
          stream.on('end', () => zip.readEntry());
        });
      });
      zip.readEntry();
    });
  });
}

function normalizeHeader(value) {
  return value.normalize('NFKC').toLowerCase().replace(/[\s\-_/()·]/gu, '');
}

function cellValue(cell) {
  const source = cell.value;
  const formula = source && typeof source === 'object' && ('formula' in source || 'sharedFormula' in source);
  const value = formula ? source.result ?? source : source;
  if (value == null) return '';
  if (value instanceof Date) return Number.isNaN(value.valueOf()) ? value : value.toISOString().slice(0, 10);
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string') return value;
  if ('formula' in Object(value) || 'sharedFormula' in Object(value)) return value;
  if (Array.isArray(value.richText)) return value.richText.map((part) => part.text).join('');
  if (typeof value.text === 'string') return value.text;
  return value;
}

function headerColumns(sheet, fields) {
  let best = null;
  for (let number = 1; number <= Math.min(sheet.rowCount, 35); number++) {
    const cells = new Map();
    sheet.getRow(number).eachCell((cell, column) => {
      const value = cellValue(cell);
      if (typeof value === 'string') {
        const key = normalizeHeader(value);
        cells.set(key, cells.has(key) ? null : column);
      }
    });
    const columns = fields.map(({ label, aliases = [] }) => {
      const matches = [...new Set([label, ...aliases].map(normalizeHeader))]
        .filter((header) => cells.has(header)).map((header) => cells.get(header));
      return matches.length === 1 ? matches[0] : null;
    });
    const score = columns.filter(Boolean).length;
    if (!best || score > best.score) best = { number, columns, score };
  }
  return best;
}

export function validateBatch(kind, entries) {
  if (!Array.isArray(entries) || entries.length < 1 || entries.length > rowLimit) {
    return { rows: [], issues: [{ number: null, messages: [`데이터 행을 1~${rowLimit}개로 맞춰 주세요.`] }] };
  }
  const keys = new Map();
  const emails = new Map();
  const rows = [];
  const issues = [];
  for (const { number, input } of entries) {
    const result = validateRecord(kind, input);
    const { row } = result;
    if (kind === 'performance' && !result.issues.length) identifyPerformance(row);
    const key = row[modelFor(kind).fields[0].key];
    if (key && keys.has(key)) result.issues.push(`식별자가 ${keys.get(key)}행과 중복됩니다.`);
    if (key && !keys.has(key)) keys.set(key, number);
    if (kind === 'people' && row.email) {
      if (emails.has(row.email)) result.issues.push(`이메일이 ${emails.get(row.email)}행과 중복됩니다.`);
      else emails.set(row.email, number);
    }
    if (result.issues.length) issues.push({ number, messages: result.issues });
    else rows.push(row);
  }
  return { rows, issues };
}

export async function previewWorkbook(kind, buffer, selected) {
  await checkArchive(buffer);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(buffer);
  const { fields } = modelFor(kind);
  const options = book.worksheets
    .filter((sheet) => sheet.state === 'visible')
    .map((sheet) => ({ sheet, header: headerColumns(sheet, fields) }));
  if (!options.length) throw new WorkbookError('보이는 워크시트가 없습니다.');
  const sheets = options.map(({ sheet }) => sheet.name);
  if (!selected && options.length > 1) return { sheets, selected: null, rows: [], issues: [] };
  const choice = options.find(({ sheet }) => sheet.name === (selected || sheets[0]));
  if (!choice) throw new WorkbookError('가져올 시트를 확인해 주세요.');
  const { sheet, header } = choice;
  const missing = fields.filter((field, index) => (field.required || field.headerRequired) && !header?.columns[index]);
  if (missing.length) {
    return { sheets, selected: sheet.name, rows: [], issues: [{ number: null, messages: [
      `필수 열을 한 번씩 포함해 주세요. ${missing.map(({ label }) => label).join(', ')}`,
    ] }] };
  }

  const entries = [];
  sheet.eachRow((row, number) => {
    if (number <= header.number || entries.length > rowLimit) return;
    const input = Object.fromEntries(fields.map(({ key }, index) => [
      key, header.columns[index] ? cellValue(row.getCell(header.columns[index])) : '',
    ]));
    const populated = Object.entries(input).filter(([, value]) => typeof value === 'string' ? Boolean(value.trim()) : Boolean(value));
    if (!populated.length) return;

    // The original files extend numbering and calculated columns into unused rows.
    const unresolvedFormula = ([, value]) => typeof value === 'object' &&
      ('formula' in value || 'sharedFormula' in value);
    const rosterPlaceholder = kind === 'people' && sheet.name === '통합명부' &&
      populated.every((entry) => entry[0] === 'employee_id' || unresolvedFormula(entry));
    const performancePlaceholder = kind === 'performance' && sheet.name === '실적증빙리스트' &&
      populated.length === 1 && populated[0][0] === 'record_key';
    if (!rosterPlaceholder && !performancePlaceholder) entries.push({ number, input });
  });
  return { sheets, selected: sheet.name, ...validateBatch(kind, entries) };
}

export async function exportWorkbook(kind, rows) {
  const { label, fields } = modelFor(kind);
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet(label, { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = fields.map(({ key, label, max }) => ({ header: label, key, width: max > 160 ? 34 : Math.max(15, label.length * 3) }));
  for (const row of rows) sheet.addRow(row);
  sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF28466A' } };
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: fields.length } };
  return book.xlsx.writeBuffer();
}
