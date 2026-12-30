import { useEffect, useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';

type InstallPrompt = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

type InstallWindow = Window & {
  __pocketGuardInstallPrompt?: InstallPrompt;
  navigator: Navigator & { standalone?: boolean };
};

function getInstallWindow(): InstallWindow | null {
  return Platform.OS === 'web' && typeof window !== 'undefined' ? window : null;
}

function isInstalled(browser: InstallWindow): boolean {
  return (
    browser.navigator.standalone === true ||
    browser.matchMedia?.('(display-mode: standalone)').matches === true
  );
}

export function InstallApp() {
  const [installed, setInstalled] = useState(false);
  const [available, setAvailable] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    const browser = getInstallWindow();
    if (!browser) return;
    const refresh = () => {
      setInstalled(isInstalled(browser));
      setAvailable(Boolean(browser.__pocketGuardInstallPrompt));
    };
    const media = browser.matchMedia?.('(display-mode: standalone)');
    refresh();
    browser.addEventListener('pocket-guard-install-ready', refresh);
    browser.addEventListener('pocket-guard-installed', refresh);
    media?.addEventListener('change', refresh);
    return () => {
      browser.removeEventListener('pocket-guard-install-ready', refresh);
      browser.removeEventListener('pocket-guard-installed', refresh);
      media?.removeEventListener('change', refresh);
    };
  }, []);

  if (Platform.OS !== 'web' || installed) return null;

  const install = async () => {
    const browser = getInstallWindow();
    if (!browser) return;
    const prompt = browser.__pocketGuardInstallPrompt;
    if (!prompt) {
      setMessage(
        'Use your browser menu to install Pocket Guard or add it to your Home Screen. On iPhone or iPad, open Share and choose Add to Home Screen.',
      );
      return;
    }
    setMessage(null);
    try {
      await prompt.prompt();
      const choice = await prompt.userChoice;
      if (choice.outcome === 'accepted') setInstalled(true);
    } catch {
      setMessage(
        'The install prompt could not be opened. Use your browser menu to install Pocket Guard.',
      );
    } finally {
      delete browser.__pocketGuardInstallPrompt;
      setAvailable(false);
    }
  };

  return (
    <View className="mb-6 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 dark:border-emerald-900 dark:bg-emerald-950/40">
      <Text className="text-base font-bold text-slate-900 dark:text-slate-100">
        Pocket Guard on your device
      </Text>
      <Text className="mt-1 text-sm text-slate-700 dark:text-slate-300">
        Install the web app for quick access and offline use.
      </Text>
      <Pressable
        accessibilityRole="button"
        onPress={() => void install()}
        className="mt-3 min-h-11 justify-center self-start rounded-xl bg-emerald-700 px-4 py-2"
      >
        <Text className="font-bold text-white">
          {available ? 'Install Pocket Guard' : 'How to install Pocket Guard'}
        </Text>
      </Pressable>
      {message ? (
        <Text accessibilityRole="alert" className="mt-3 text-sm text-slate-700 dark:text-slate-300">
          {message}
        </Text>
      ) : null}
    </View>
  );
}
