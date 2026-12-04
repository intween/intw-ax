import './globals.css';

export const metadata = {
  title: { default: 'INTLAS · 인트윈 업무 허브', template: '%s · INTLAS' },
  description: 'INTLAS — INTWEEN 인력·실적·제안·증명서 업무를 한곳에서',
  robots: { index: false, follow: false },
};

// 푸터는 모든 페이지(로그인 화면 포함) 맨 아래에 붙는다.
export default function RootLayout({ children }) {
  return <html lang="ko"><body>
    {children}
    <footer className="il-footer">
      <span>© 2027 INTWEEN. All rights reserved.</span>
      <span>Developed by <a href="https://khkim1729.github.io/" target="_blank" rel="noopener">Kyeonghun Kim</a></span>
    </footer>
  </body></html>;
}
