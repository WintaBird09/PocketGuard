import { Fragment, useEffect, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useRootNavigationState, useRouter, useSegments } from 'expo-router';

import { scheduleNotificationRefresh } from '@/src/notifications/schedule';

import { useAuth } from './AuthProvider';
import { isProfileComplete } from './personalInfo';
import { resolveAuthRedirect } from './guard';

export function AuthGate({ children }: { children: ReactNode }) {
  const {
    session,
    loading,
    localDatabaseStatus,
    localDatabaseError,
    retryLocalDatabase,
    deletionChecking,
    deletionPending,
    deletionBusy,
    deletionError,
    deletionCanCancel,
    retryAccountDeletion,
    cancelAccountDeletion,
  } = useAuth();
  const router = useRouter();
  const segments = useSegments();
  const navigationReady = Boolean(useRootNavigationState()?.key);
  const signedIn = session !== null;
  const userId = session?.user.id ?? null;
  const profileComplete = isProfileComplete(session?.user);
  const segmentKey = segments.join('/');

  useEffect(() => {
    if (loading || deletionChecking || deletionPending || deletionError || !navigationReady) return;
    const target = resolveAuthRedirect({
      segments: segmentKey ? segmentKey.split('/') : [],
      signedIn,
      profileComplete,
    });
    if (target) router.replace(target as Parameters<typeof router.replace>[0]);
  }, [
    loading,
    deletionChecking,
    deletionPending,
    deletionError,
    navigationReady,
    profileComplete,
    router,
    segmentKey,
    signedIn,
  ]);

  useEffect(() => {
    if (localDatabaseStatus === 'ready' && !deletionChecking && !deletionPending && !deletionError)
      scheduleNotificationRefresh();
  }, [localDatabaseStatus, deletionChecking, deletionPending, deletionError]);

  if (loading || deletionChecking) {
    return (
      <View className="flex-1 items-center justify-center bg-slate-50 dark:bg-slate-800">
        <Text className="text-base font-medium text-slate-600 dark:text-slate-300">
          Checking your sign-in…
        </Text>
      </View>
    );
  }

  if (deletionPending || deletionError) {
    return (
      <View className="flex-1 items-center justify-center bg-slate-50 dark:bg-slate-800 p-6">
        <Text className="text-center text-lg font-bold text-slate-900 dark:text-slate-100">
          {deletionBusy ? 'Deleting your account…' : 'Account deletion needs attention'}
        </Text>
        <Text className="mt-2 text-center text-sm text-slate-600 dark:text-slate-300">
          {deletionError ?? 'Please keep the app open while your account and data are deleted.'}
        </Text>
        {!deletionBusy ? (
          <>
            <Pressable
              accessibilityRole="button"
              onPress={retryAccountDeletion}
              className="mt-5 min-h-12 rounded-xl bg-emerald-600 px-5 py-3"
            >
              <Text className="font-bold text-white">Try again</Text>
            </Pressable>
            {deletionCanCancel ? (
              <Pressable
                accessibilityRole="button"
                onPress={cancelAccountDeletion}
                className="mt-3 min-h-12 rounded-xl border border-slate-400 px-5 py-3"
              >
                <Text className="font-bold text-slate-900 dark:text-slate-100">
                  Cancel deletion
                </Text>
              </Pressable>
            ) : null}
          </>
        ) : null}
      </View>
    );
  }

  if (signedIn && localDatabaseStatus === 'failed') {
    return (
      <View className="flex-1 items-center justify-center bg-slate-50 dark:bg-slate-800 p-6">
        <Text className="text-center text-lg font-bold text-slate-900 dark:text-slate-100">
          Pocket Guard could not open your data
        </Text>
        <Text className="mt-2 text-center text-sm text-red-700 dark:text-red-400">
          {localDatabaseError}
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={retryLocalDatabase}
          className="mt-5 rounded-xl bg-emerald-600 px-5 py-3"
        >
          <Text className="font-bold text-white">Try again</Text>
        </Pressable>
      </View>
    );
  }

  if (signedIn && localDatabaseStatus !== 'ready') {
    return (
      <View className="flex-1 items-center justify-center bg-slate-50 dark:bg-slate-800">
        <Text className="text-base font-medium text-slate-600 dark:text-slate-300">
          Preparing your household…
        </Text>
      </View>
    );
  }

  // Keyed by account so no screen or provider state survives a switch of user.
  return <Fragment key={userId ?? 'signed-out'}>{children}</Fragment>;
}
