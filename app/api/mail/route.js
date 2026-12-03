import { denied, portalSession, reply, sameOrigin } from '../../../lib/session';
import { certificateMessage, mailTypes, maxCertificateBytes, maxCertificateRows, replyTo, sender } from '../../../lib/certificate-mail.mjs';

export const runtime = 'nodejs';
const addressPattern = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;
const batchPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export async function POST(request) {
  if (!sameOrigin(request)) return reply({ error: '요청 출처를 확인해 주세요.' }, 403);
  const { role, id } = await portalSession();
  if (role !== 'owner') return denied(role);
  const key = process.env.RESEND_API_KEY;
  if (!key || process.env.P2_CERTIFICATE_MAIL_ENABLED !== 'true') return reply({ error: '발송 연결이 아직 설정되지 않았습니다.' }, 503);
  if (Number(request.headers.get('content-length')) > maxCertificateBytes + 65536) {
    return reply({ error: '첨부 합계는 최대 3MB입니다.' }, 413);
  }
  const form = await request.formData().catch(() => null);
  const kind = form?.get('kind');
  const note = form?.get('note');
  const batch = form?.get('batch');
  const recipients = form?.getAll('recipient') ?? [];
  const files = form?.getAll('document') ?? [];
  if (!mailTypes.includes(kind) || typeof note !== 'string' || note.length > 1200 ||
    typeof batch !== 'string' || !batchPattern.test(batch) || form.get('confirmed') !== 'yes' ||
    recipients.length < 1 || recipients.length > maxCertificateRows || recipients.length !== files.length ||
    recipients.some(email => typeof email !== 'string' || email.length > 254 || !addressPattern.test(email)) ||
    new Set(recipients.map(email => email.toLowerCase())).size !== recipients.length ||
    files.some(file => !(file instanceof File) || file.size < 5 || !/^[^/\\\x00-\x1f]{1,150}\.pdf$/iu.test(file.name)) ||
    files.reduce((total, file) => total + file.size, 0) > maxCertificateBytes) {
    return reply({ error: '확인한 수신자와 수신자별 PDF를 입력해 주세요. 중복 이메일은 한 번만 지정할 수 있습니다.' }, 400);
  }
  const attachments = await Promise.all(files.map(async file => ({
    bytes: Buffer.from(await file.arrayBuffer()), filename: file.name,
  })));
  if (attachments.some(({ bytes }) => bytes.subarray(0, 5).toString('ascii') !== '%PDF-')) {
    return reply({ error: '첨부 파일이 PDF 문서인지 확인해 주세요.' }, 400);
  }

  const message = certificateMessage(kind, note.trim());
  const results = [];
  for (const [index, email] of recipients.entries()) {
    const { bytes, filename } = attachments[index];
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(8000),
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'Idempotency-Key': `p2-cert-${id}-${batch}-${index}` },
        body: JSON.stringify({ from: sender, reply_to: replyTo, to: [email], ...message,
          attachments: [{ filename, content: bytes.toString('base64'), content_type: 'application/pdf' }],
        }),
      });
      const data = await response.json().catch(() => ({}));
      results.push({ email, accepted: response.ok && typeof data.id === 'string' });
    } catch {
      results.push({ email, accepted: false });
    }
  }
  return reply({ results });
}
