const { generateSW } = require('workbox-build');
const path = require('node:path');

const directory = path.resolve(__dirname, '../dist');

generateSW({
  globDirectory: directory,
  globPatterns: ['**/*.{html,js,css,wasm,ttf,woff,woff2,png,jpg,jpeg,svg,webp,ico,json}'],
  globIgnores: ['**/sw.js', '**/workbox-*.js'],
  swDest: path.join(directory, 'sw.js'),
  maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
  cleanupOutdatedCaches: true,
  clientsClaim: true,
  navigateFallback: '/index.html',
  navigateFallbackDenylist: [/^\/_expo\//, /^\/assets\//, /^\/icons\//],
  sourcemap: false,
}).then(({ count, size, warnings }) => {
  for (const warning of warnings) console.warn(warning);
  console.log(`PWA: precached ${count} files (${Math.round(size / 1024)} KiB).`);
}).catch((error) => {
  console.error('PWA build failed:', error);
  process.exitCode = 1;
});
