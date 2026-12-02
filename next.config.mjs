// RFP 담당 추가: pdfjs-dist는 번들하지 않고 Node 런타임에서 직접 로드한다(번들 시 PDF 열기 실패 확인됨).
const nextConfig = { serverExternalPackages: ['pdfjs-dist'] };
export default nextConfig;
