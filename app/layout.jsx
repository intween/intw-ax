import './globals.css';

export const metadata = {
  title: 'INTWEEN Atlas · 인트윈 아틀라스',
  description: '인트윈 기획실 업무 허브 — 조직도·명부·실적·제안서·증명서를 한곳에서',
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }) {
  return <html lang="ko"><body>{children}</body></html>;
}
