import { useEffect, useRef, useState } from 'react';
import { Text, TextInput } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';

import { useAuth } from '@/src/auth/AuthProvider';
import { minPasswordLength } from '@/src/auth/password';
import { Banner, Button } from '@/src/ui/controls';
import { useAuthBackground } from '@/src/ui/authBackground';
import { PageLayout } from '@/src/ui/PageLayout';

const inputClass =
  'mt-3 min-h-12 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-3 text-base text-slate-900 dark:text-slate-100';

export default function ResetPasswordScreen() {
  const params = useLocalSearchParams<{
    code?: string | string[];
    error?: string | string[];
    error_description?: string | string[];
  }>();
  const router = useRouter();
  const { session, exchangeCode, updatePassword } = useAuth();
  const background = useAuthBackground();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const processedCode = useRef<string | null>(null);

  const code = Array.isArray(params.code) ? params.code[0] : params.code;
  const linkErrorDescription = Array.isArray(params.error_description)
    ? params.error_description[0]
    : params.error_description;
  const linkErrorCode = Array.isArray(params.error) ? params.error[0] : params.error;
  const linkError = linkErrorDescription || linkErrorCode || null;

  useEffect(() => {
    if (linkError || !code || session || processedCode.current === code) return;
    processedCode.current = code;
    exchangeCode(code).catch((cause: unknown) => {
      setError(
        cause instanceof Error
          ? cause.message
          : 'This reset link is invalid or has expired. Request a new one.',
      );
    });
  }, [code, exchangeCode, linkError, session]);

  const validationError =
    password.length > 0 && password.length < minPasswordLength
      ? `Use at least ${minPasswordLength} characters.`
      : confirm.length > 0 && confirm !== password
        ? 'Passwords do not match.'
        : null;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await updatePassword(password);
      setSaved(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to update the password.');
    } finally {
      setBusy(false);
    }
  };

  const blockingError =
    error ??
    linkError ??
    (!session && !code
      ? 'Open the password reset link from your email on this device to continue.'
      : null);

  if (saved) {
    return (
      <PageLayout
        title="Password updated"
        subtitle="You are signed in"
        backgroundImage={background}
      >
        <Banner tone="success">
          Your password has been changed. Use it the next time you sign in.
        </Banner>
        <Button label="Continue to Pocket Guard" onPress={() => router.replace('/(tabs)')} />
      </PageLayout>
    );
  }

  if (!session) {
    return (
      <PageLayout
        title="Reset password"
        subtitle="Verifying your reset link"
        backgroundImage={background}
      >
        {blockingError ? <Banner tone="error">{blockingError}</Banner> : null}
        {blockingError ? (
          <Button label="Back to sign in" onPress={() => router.replace('/login')} />
        ) : (
          <Text className="text-sm text-slate-600 dark:text-slate-300">
            Checking the reset link…
          </Text>
        )}
      </PageLayout>
    );
  }

  return (
    <PageLayout
      title="Choose a new password"
      subtitle={`For ${session.user.email ?? 'your account'}`}
      backgroundImage={background}
    >
      {error ? <Banner tone="error">{error}</Banner> : null}
      {validationError ? <Banner tone="error">{validationError}</Banner> : null}

      <TextInput
        accessibilityLabel="New password"
        autoCapitalize="none"
        autoComplete="new-password"
        autoCorrect={false}
        className={inputClass}
        onChangeText={setPassword}
        placeholder={`New password (min ${minPasswordLength} characters)`}
        secureTextEntry
        value={password}
      />
      <TextInput
        accessibilityLabel="Confirm new password"
        autoCapitalize="none"
        autoComplete="new-password"
        autoCorrect={false}
        className={`${inputClass} mb-4`}
        onChangeText={setConfirm}
        placeholder="Repeat the new password"
        secureTextEntry
        value={confirm}
      />

      <Button
        label={busy ? 'Saving…' : 'Save new password'}
        disabled={busy || password.length < minPasswordLength || confirm !== password}
        onPress={() => void submit()}
      />
    </PageLayout>
  );
}
