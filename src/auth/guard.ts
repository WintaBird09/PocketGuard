export const loginRoute = '/login' as const;
export const homeRoute = '/(tabs)' as const;
export const onboardingRoute = '/onboarding' as const;

export type AuthGateInput = {
  segments: readonly string[];
  signedIn: boolean;
  profileComplete: boolean;
};

// Returns the route the user must be sent to, or null when the current route is allowed.
export function resolveAuthRedirect({
  segments,
  signedIn,
  profileComplete,
}: AuthGateInput): string | null {
  const [first, second] = segments;
  const isCredentialScreen = first === 'login' || first === 'signup' || first === 'forgot-password';
  const isAuthCallback = first === 'auth' && second === 'callback';
  const isPasswordReset = first === 'auth' && second === 'reset-password';

  if (!signedIn) return isCredentialScreen || isAuthCallback || isPasswordReset ? null : loginRoute;
  // The recovery link signs the user in; they must stay here to choose a new password.
  if (isPasswordReset) return null;
  if (isCredentialScreen || isAuthCallback) return profileComplete ? homeRoute : onboardingRoute;
  // New accounts must finish personal details before reaching anything else.
  if (!profileComplete && first !== 'onboarding') return onboardingRoute;
  return null;
}
