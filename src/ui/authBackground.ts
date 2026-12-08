import type { ImageSourcePropType } from 'react-native';

import lightBackground from '../../assets/login-bg-light.png';
import darkBackground from '../../assets/login-bg-dark.png';

import { useAppTheme } from './ThemeProvider';

/** Theme-matching decorative background for the auth screens. */
export function useAuthBackground(): ImageSourcePropType {
  const { scheme } = useAppTheme();
  return (scheme === 'dark' ? darkBackground : lightBackground) as ImageSourcePropType;
}
