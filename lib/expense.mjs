// 법인카드 영수증 — Expense.gs 이식. 읽은 값은 사람이 확인한 뒤에만 저장한다.
export const ACCOUNTS = ['식비', '회의비', '교통비', '소모품비', '행사운영비', '홍보비', '기타'];
export const RECEIPT_MAX_BYTES = 4 * 1024 * 1024;
export const receiptOcrConfigured = (env = process.env) => Boolean(String(env.RECEIPT_OCR_API_KEY || '').trim());

export function validateExpense(input) {
  const issues = [], text = (v, max) => String(v ?? '').trim().slice(0, max);
  const amount = Math.round(Number(String(input?.amount ?? '').replace(/,/g, '')));
  const date = text(input?.date, 10);
  if (!(amount > 0) || amount > 1e12) issues.push('금액을 확인해 주세요.');
  const d = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00Z`) : null;
  if (!d || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== date) issues.push('사용일자를 확인해 주세요.');
  const purpose = text(input?.purpose, 500);
  if (!purpose) issues.push('사유·참석자를 적어 주세요. 나중에 되짚을 때 가장 필요한 정보입니다.');
  const card = text(input?.card, 4);
  if (card && !/^\d{4}$/.test(card)) issues.push('카드 끝 4자리는 숫자 4개로 입력해 주세요.');
  return { issues, row: {
    spent_on: date, store: text(input?.store, 200) || null, amount, card_last4: card || null,
    account: ACCOUNTS.includes(input?.account) ? input.account : text(input?.account, 60) || null,
    project: text(input?.project, 200) || null, purpose, note: text(input?.note, 500) || null } };
}

/** OCR 글자에서 규칙으로 값을 찾는다(비교·보조용). */
export function parseReceiptText(text) {
  const lines = String(text ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let amount = 0;
  for (const l of lines) {
    if (!/(합\s*계|총\s*액|결제\s*금액|승인\s*금액|총\s*구매액|판매\s*금액)/.test(l) || /(받은|거스름|부가|공급가|면세|과세물품)/.test(l)) continue;
    for (const n of l.replace(/[^0-9,]/g, ' ').split(/\s+/).map((v) => Number(v.replace(/,/g, ''))).filter((v) => v >= 100)) amount = Math.max(amount, n);
  }
  const m = String(text).match(/(20\d{2})[.\-\/년\s]+(\d{1,2})[.\-\/월\s]+(\d{1,2})/);
  const date = m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : '';
  const c = String(text).match(/\d{4}[-*\s]+\*{2,}[-*\s]*\d{0,4}[-*\s]*(\d{4})/);
  return { date, amount, card: c?.[1] ?? '', store: lines[0] ?? '' };
}

const PROMPT = '한국 영수증 사진이다. JSON만 답하라: {"isReceipt":boolean,"date":"YYYY-MM-DD","store":"상호","amount":결제금액 숫자,"card":"카드 끝4자리 또는 빈 문자열","confidence":"high|low"}. 모르면 빈 값.';

/** 외부 비전 API(OpenAI 호환). RECEIPT_OCR_API_KEY 가 있을 때만 호출한다. */
export async function readReceipt({ base64, mimeType }, { env = process.env, fetchImpl = fetch } = {}) {
  if (!receiptOcrConfigured(env)) throw Object.assign(new Error('영수증 자동 읽기는 연결 설정이 필요합니다. 직접 입력해 주세요.'), { code: 'NOT_CONFIGURED' });
  if (base64.length * 0.75 > RECEIPT_MAX_BYTES) throw new Error('사진이 너무 큽니다. 4MB 이하로 올려 주세요.');
  const response = await fetchImpl(env.RECEIPT_OCR_ENDPOINT || 'https://api.openai.com/v1/chat/completions', {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${env.RECEIPT_OCR_API_KEY}` },
    body: JSON.stringify({ model: env.RECEIPT_OCR_MODEL || 'gpt-4o-mini', temperature: 0, max_tokens: 300, response_format: { type: 'json_object' },
      messages: [{ role: 'user', content: [{ type: 'text', text: PROMPT }, { type: 'image_url', image_url: { url: `data:${mimeType};base64,${base64}` } }] }] }),
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error('영수증을 읽지 못했습니다. 직접 입력해 주세요.');
  let v;
  try { v = JSON.parse((await response.json()).choices[0].message.content); } catch { throw new Error('영수증을 읽지 못했습니다. 다시 찍어 주세요.'); }
  if (v.isReceipt === false) throw new Error('영수증으로 보이지 않습니다. 다시 찍어 주세요.');
  return { date: /^\d{4}-\d{2}-\d{2}$/.test(v.date) ? v.date : '', store: String(v.store ?? '').slice(0, 200),
    amount: Math.max(0, Math.round(Number(v.amount) || 0)), card: /^\d{4}$/.test(v.card) ? v.card : '', confidence: v.confidence === 'low' ? 'low' : 'high' };
}
