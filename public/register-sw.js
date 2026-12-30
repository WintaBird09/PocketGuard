/* global window, location */
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  window.__pocketGuardInstallPrompt = event;
  window.dispatchEvent(new Event('pocket-guard-install-ready'));
});

window.addEventListener('appinstalled', () => {
  window.__pocketGuardInstallPrompt = undefined;
  window.dispatchEvent(new Event('pocket-guard-installed'));
});

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
  window.addEventListener('load', async () => {
    try {
      const response = await fetch('/sw.js', { method: 'HEAD', cache: 'no-store' });
      if (!response.ok || !response.headers.get('content-type')?.includes('javascript')) return;
      await navigator.serviceWorker.register('/sw.js');
    } catch (error) {
      console.warn('[Pocket Guard] Service worker registration failed.', error);
    }
  });
}
