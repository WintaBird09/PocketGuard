import { useState } from 'react';
import { Text, TextInput } from 'react-native';
import { Link, useLocalSearchParams } from 'expo-router';

import { useAuth } from '@/src/auth/AuthProvider';
import { authConfigurationError } from '@/src/auth/client';
import { Banner, Button } from '@/src/ui/controls';
import { useAuthBackground } from '@/src/ui/authBackground';
import { PageLayout } from '@/src/ui/PageLayout';

const inputClass =
  'mt-3 mb-4 min-h-12 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-3 text-base text-slate-900 dark:text-slate-100';

export default function ForgotPasswordScreen() {
  const params = useLocalSearchParams<{ email?: string | string[] }>();
  const initialEmail = Array.isArray(params.email) ? params.email[0] : params.email;
  const { sendPasswordReset } = useAuth();
  const background = useAuthBackground();
  const [email, setEmail] = useState(initialEmail ?? '');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const trimmedEmail = email.trim();

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await sendPasswordReset(trimmedEmail);
      // The same message regardless of whether the account exists, so the form
      // cannot be used to discover which email addresses are registered.
      setSent(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to send the reset link.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <PageLayout
      title="Reset password"
      subtitle="We will email you a link to choose a new one"
      backgroundImage={background}
    >
      {authConfigurationError ? <Banner tone="error">{authConfigurationError}</Banner> : null}
      {error ? <Banner tone="error">{error}</Banner> : null}
      {sent ? (
        <Banner tone="success">
          If an account exists for {trimmedEmail}, a password reset link is on its way. Open it on
          this device to choose a new password. The link expires after a short time.
        </Banner>
      ) : null}

      <TextInput
        accessibilityLabel="Email address"
        autoCapitalize="none"
        autoComplete="email"
        autoCorrect={false}
        className={inputClass}
        keyboardType="email-address"
        onChangeText={setEmail}
        placeholder="you@example.com"
        value={email}
      />

      <Button
        label={busy ? 'Sending…' : sent ? 'Resend reset link' : 'Send reset link'}
        disabled={busy || authConfigurationError !== null || trimmedEmail.length === 0}
        onPress={() => void submit()}
      />

      <Text className="mt-6 text-center text-sm text-slate-600 dark:text-slate-300">
        Remembered it?{' '}
        <Link href="/login" className="font-bold text-slate-900 dark:text-slate-100">
          Back to sign in
        </Link>
      </Text>
    </PageLayout>
  );
}
