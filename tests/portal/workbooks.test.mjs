import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import { exportWorkbook, previewWorkbook } from '../../lib/workbooks.mjs';

async function write(sheetName, rows, { multiple = false, macro = false } = {}) {
  const book = new ExcelJS.Workbook();
  book.addWorksheet(sheetName).addRows(rows);
  if (multiple) book.addWorksheet('참고').addRow(['참고']);
  const bytes = await book.xlsx.writeBuffer();
  if (!macro) return Buffer.from(bytes);
  const entries = unzipSync(new Uint8Array(bytes));
  const types = strFromU8(entries['[Content_Types].xml'])
    .replace('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml', 'application/vnd.ms-excel.sheet.macroEnabled.main+xml')
    .replace('</Types>', '<Override PartName="/xl/vbaProject.bin" ContentType="application/vnd.ms-office.vbaProject"/></Types>');
  entries['[Content_Types].xml'] = strToU8(types);
  entries['xl/vbaProject.bin'] = strToU8('synthetic inert fixture');
  return Buffer.from(zipSync(entries));
}

test('reads synthetic XLSM layout, asks for sheet selection and preserves a missing email', async () => {
  const bytes = await write('통합명부', [
    ['합성 통합명부'], [], [], [], [], [], [],
    ['관리번호', '근무구분', '부서', '이름', '직위', '재직상태', '인트윈 입사일', '퇴사일', '재직기간', '', '', '', '이메일 주소'],
    ['E-002', '비상근', '합성팀', '가상 인력', '직원', '퇴사', new Date('2023-08-12Z'), '2024.10.19.', { formula: '"1년"', result: '1년' }],
  ], { multiple: true, macro: true });
  assert.deepEqual((await previewWorkbook('people', bytes)).sheets, ['통합명부', '참고']);
  const result = await previewWorkbook('people', bytes, '통합명부');
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.rows[0], {
    employee_id: 'E-002', email: null, name: '가상 인력', department: '합성팀', position: '직원',
    work_type: '비상근', employment_status: '퇴사', hired_on: '2023-08-12', left_on: '2024-10-19', employment_period: '1년',
  });
  const exported = await exportWorkbook('people', result.rows);
  assert.deepEqual((await previewWorkbook('people', exported)).rows, result.rows);
});

test('reads synthetic evidence workbook fields, supports blank issuer and round-trips XLSX', async () => {
  const bytes = await write('실적증빙리스트', [
    ['테스트'], [], [], [], [], [], [], [], [],
    ['순번', '실적증명 발급 상태', '사업부서', '연도', '', '과업명', '용역 개요', '발급기관', '금액', '계약일자', '계약기간'],
    [42, '완료', '합성팀', 2025, null, '가상 사업', '가상 내용', null, '1,000,000', new Date('2025-03-04Z'), '2025.03~2025.08'],
  ]);
  const result = await previewWorkbook('performance', bytes);
  assert.deepEqual(result.issues, []);
  assert.equal(result.rows[0].amount, '1000000');
  assert.equal(result.rows[0].record_key, '42');
  assert.equal(result.rows[0].issuer, null);
  assert.equal(result.rows[0].note, '가상 내용');
  assert.deepEqual((await previewWorkbook('performance', await exportWorkbook('performance', result.rows))).rows, result.rows);
});

test('finds duplicate employee emails and refuses malformed workbook inputs', async () => {
  const bytes = await write('명부', [
    ['관리번호', '이름', '근무형태', '재직상태', '이메일'],
    ['E-1', '가상 가', '상근', '재직', 'p2-synthetic-employee-001@intw.co.kr'],
    ['E-2', '가상 나', '비상근', '오입력', 'P2-SYNTHETIC-EMPLOYEE-001@intw.co.kr'],
  ]);
  const result = await previewWorkbook('people', bytes);
  assert.equal(result.issues[0].number, 3);
  assert.equal(result.issues[0].messages.length, 2);
  await assert.rejects(previewWorkbook('people', Buffer.from('invalid bytes')));
});
