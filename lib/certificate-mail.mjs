export const sender = 'Intween 제안요청서 AX <notifications@notify.intw.co.kr>';
export const replyTo = 'sasurae@intw.co.kr';
export const mailTypes = ['재직증명서', '경력증명서'];
export const maxCertificateRows = 10;
export const maxCertificateBytes = 3 * 1024 * 1024;

export function certificateMessage(kind, note) {
  return {
    subject: `[인트윈] ${kind} 전달드립니다`,
    text: `안녕하세요. 인트윈 기획실입니다.\n\n요청하신 ${kind}를 첨부합니다. 성명, 발급일과 기재 내용을 확인해 주세요.${note ? '\n\n' + note : ''}\n\n문의 사항이나 정정 요청은 이 메일에 회신해 주세요.\n감사합니다.\n인트윈 기획실`,
  };
}
