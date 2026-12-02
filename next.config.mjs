const nextConfig = {
  serverExternalPackages: ['pdfjs-dist'],
  outputFileTracingIncludes: {
    '/api/rfp/*': [
      './modules/rfp/hwp-worker.cjs',
      './node_modules/cfb/cfb.js',
      './node_modules/cfb/package.json',
      './node_modules/adler-32/**/*',
      './node_modules/crc-32/**/*',
    ],
  },
};
export default nextConfig;
