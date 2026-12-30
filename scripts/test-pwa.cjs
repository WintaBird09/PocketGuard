const assert = require('node:assert/strict');
const { existsSync } = require('node:fs');
const { chromium } = require('playwright-core');

const base = process.env.PWA_URL || 'http://localhost:4173';
const executablePath = process.env.CHROME_PATH || [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
].find(existsSync);

const user = {
  id: '11111111-1111-4111-8111-111111111111',
  aud: 'authenticated',
  role: 'authenticated',
  email: 'pwa-test@example.test',
  app_metadata: {},
  user_metadata: { display_name: 'PWA Test', profile_complete: true },
  created_at: '2026-01-01T00:00:00.000Z',
};
const householdId = '22222222-2222-4222-8222-222222222222';

function authSession() {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ sub: user.id, exp, role: 'authenticated' })).toString('base64url');
  return { access_token: `${header}.${payload}.test`, refresh_token: 'test-refresh', expires_in: 3600, expires_at: exp, token_type: 'bearer', user };
}

async function mockSupabase(context) {
  const headers = {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': '*',
    'access-control-allow-methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  };
  await context.route('**/auth/v1/**', async (route) => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname;
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (pathname.endsWith('/token')) return route.fulfill({ json: authSession(), headers });
    if (pathname.endsWith('/user')) return route.fulfill({ json: user, headers });
    return route.fulfill({ json: {}, headers });
  });
  await context.route('**/rest/v1/**', async (route) => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname;
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (pathname.endsWith('/rpc/bootstrap_household')) {
      return route.fulfill({ json: householdId, headers });
    }
    return route.fulfill({ json: [], headers });
  });
}

async function main() {
  assert(executablePath, 'Install Chrome/Chromium or set CHROME_PATH to its executable.');
  const browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${base}/login`);
    await page.getByText('Sign in to open Pocket Guard').waitFor();
    assert.equal(await page.title(), 'Pocket Guard');
    assert.equal(await page.locator('link[rel="manifest"]').getAttribute('href'), '/manifest.json');
    const manifest = await page.evaluate(() => fetch('/manifest.json').then((response) => response.json()));
    assert.equal(manifest.display, 'standalone');
    for (const icon of manifest.icons) {
      const status = await page.evaluate((url) => fetch(url).then((response) => response.status), icon.src);
      assert.equal(status, 200);
    }
    assert.equal(await page.evaluate(() => globalThis.crossOriginIsolated), true);
    assert.equal(await page.evaluate(() => typeof SharedArrayBuffer), 'function');
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
    const sw = await page.evaluate(() => fetch('/sw.js').then((response) => response.text()));
    assert.match(sw, /index\.html/);
    assert.match(sw, /worker-[a-f0-9]+\.js/);
    assert.match(sw, /wa-sqlite.*\.wasm/);
    assert.match(sw, /login-[a-f0-9]+\.js/);
    await page.getByText('Forgot password?').click();
    await page.getByText('We will email you a link to choose a new one').waitFor();
    await page.goBack();
    await page.getByText('Sign in to open Pocket Guard').waitFor();
    await context.setOffline(true);
    await page.reload();
    await page.getByText('Sign in to open Pocket Guard').waitFor();
    assert.deepEqual(errors, []);
    await context.setOffline(false);
    await mockSupabase(context);
    await page.getByLabel('Email address').fill(user.email);
    await page.getByLabel('Password', { exact: true }).fill('pwa-test-password');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    try {
      await page.getByRole('button', { name: 'Skip setup' }).waitFor({ timeout: 20000 });
    } catch (error) {
      console.error('Page after sign-in:', await page.locator('body').innerText(), errors);
      throw error;
    }
    await page.getByRole('button', { name: 'Skip setup' }).click();
    await page.getByText('Quick actions').waitFor({ timeout: 20000 });
    await page.goto(`${base}/more`);
    await page.getByText('Pocket Guard on your device').waitFor();
    const fallback = page.getByRole('button', { name: 'How to install Pocket Guard' });
    if (await fallback.isVisible()) {
      await fallback.click();
      await page.getByText(/Use your browser menu to install Pocket Guard/).waitFor();
    } else {
      await page.getByRole('button', { name: 'Install Pocket Guard', exact: true }).waitFor();
    }
    await page.goto(`${base}/add-transaction`);
    await page.getByLabel(/^Budget line, /).click();
    await page.getByRole('button', { name: 'Add a new budget line' }).click();
    await page.getByLabel('New budget line name').fill('PWA test category');
    await page.getByRole('button', { name: 'Fixed bill' }).click();
    await page.getByRole('button', { name: 'Create and select' }).click();
    await page.getByLabel(/^Amount in /).fill('123');
    await page.getByLabel('Transaction note').fill('PWA offline check');
    await context.setOffline(true);
    const save = page.getByRole('button', { name: 'Save', exact: true });
    const confirm = page.getByRole('button', { name: 'Confirm warning & save' });
    await save.or(confirm).click();
    if (await confirm.isVisible()) await confirm.click();
    await page.getByText('Transaction saved.', { exact: true }).waitFor();
    await page.reload();
    await page.getByText('Add transaction', { exact: true }).waitFor();
    await page.goto(`${base}/transactions`);
    await page.getByText('PWA offline check').waitFor({ timeout: 20000 });
    assert.deepEqual(errors, []);
    console.log('PWA: install metadata, deep links, isolation, service worker, offline reload and offline SQLite writes passed.');
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
