const { createServer } = require('node:http');
const { createReadStream } = require('node:fs');
const { stat } = require('node:fs/promises');
const path = require('node:path');

const directory = path.resolve(__dirname, '../dist');
const port = Number(process.env.PORT ?? 4173);
const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

createServer(async (request, response) => {
  response.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
  response.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
  let file = path.resolve(directory, `.${pathname}`);
  if (file !== directory && !file.startsWith(`${directory}${path.sep}`)) {
    response.writeHead(403).end('Forbidden');
    return;
  }
  try {
    if (!(await stat(file)).isFile()) file = path.join(directory, 'index.html');
  } catch {
    if (
      path.extname(pathname) ||
      (request.headers['sec-fetch-dest'] &&
        request.headers['sec-fetch-dest'] !== 'document') ||
      (request.headers.accept && !request.headers.accept.includes('text/html') &&
        !request.headers.accept.includes('*/*'))
    ) {
      response.writeHead(404).end('Not found');
      return;
    }
    file = path.join(directory, 'index.html');
  }
  if (pathname === '/sw.js' || pathname === '/register-sw.js' || pathname === '/manifest.json') {
    response.setHeader('Cache-Control', 'no-cache');
  } else if (pathname.startsWith('/_expo/static/') || pathname.startsWith('/assets/')) {
    response.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  }
  response.setHeader('Content-Type', contentTypes[path.extname(file)] ?? 'application/octet-stream');
  createReadStream(file).pipe(response);
}).listen(port, () => console.log(`Pocket Guard PWA: http://localhost:${port}`));
