const nextConfig = {
  serverExternalPackages: ['pdfjs-dist'],
  outputFileTracingIncludes: {
    '/api/certificates/*': ['./node_modules/@fontsource/noto-sans-kr/400.css', './node_modules/@fontsource/noto-sans-kr/700.css', './node_modules/@fontsource/noto-sans-kr/files/noto-sans-kr-*-400-normal.woff', './node_modules/@fontsource/noto-sans-kr/files/noto-sans-kr-*-700-normal.woff'],
    '/api/rfp/*': [
      './modules/rfp/hwp-worker.cjs',
      './node_modules/cfb/cfb.js',
      './node_modules/cfb/package.json',
      './node_modules/adler-32/**/*',
      './node_modules/crc-32/**/*',
      './node_modules/@fontsource/noto-sans-kr/400.css',
      './node_modules/@fontsource/noto-sans-kr/files/noto-sans-kr-*-400-normal.woff',
    ],
  },
};
export default nextConfig;
