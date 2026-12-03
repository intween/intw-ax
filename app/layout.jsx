import './globals.css';

export const metadata = {
  title: '인트윈 기획실',
  description: '인트윈 기획실 업무 포털',
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }) {
  return <html lang="ko"><body>{children}</body></html>;
}
