import './globals.css';

export const metadata = {
  title: '제안요청서 AX | 인트윈',
  description: '인트윈 제안 업무 포털',
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }) {
  return <html lang="ko"><body>{children}</body></html>;
}
