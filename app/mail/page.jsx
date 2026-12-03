import { redirect } from 'next/navigation';

// 증명서 메일은 증명서 발급 화면의 '메일 발송' 탭으로 옮겼다(기존 링크·즐겨찾기 호환).
export default function MailPage() {
  redirect('/certificates?tab=mail');
}
