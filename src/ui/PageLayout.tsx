import { useCurrency } from './CurrencyProvider';
import { useCallback, useRef, type ComponentRef, type ReactNode } from 'react';
import {
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
  type ImageSourcePropType,
} from 'react-native';
import { useFocusEffect, useSegments } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { SyncIndicator } from '@/src/sync/SyncIndicator';

type PageLayoutProps = {
  title: string;
  subtitle?: string;
  children: ReactNode;
  action?: ReactNode;
  compact?: boolean;
  smallTitle?: boolean;
  loading?: boolean;
  keyboardAware?: boolean;
  /** Full-screen decorative image rendered behind the content (e.g. auth screens). */
  backgroundImage?: ImageSourcePropType;
};

export function PageLayout({
  title,
  subtitle,
  children,
  action,
  compact = false,
  smallTitle = false,
  loading = false,
  keyboardAware = false,
  backgroundImage,
}: PageLayoutProps) {
  useCurrency(); // re-render when the currency label changes
  const insets = useSafeAreaInsets();
  const segments = useSegments();
  const { width } = useWindowDimensions();
  const wideWeb = Platform.OS === 'web' && width >= 768;
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const padding = wideWeb ? 32 : compact ? 16 : 20;
  // The tab bar already reserves the bottom inset, so only stack screens add it.
  const underTabs = segments[0] === '(tabs)';

  useFocusEffect(
    useCallback(() => {
      if (!keyboardAware || Platform.OS === 'web') return;
      const subscription = Keyboard.addListener('keyboardDidShow', () => {
        const input = TextInput.State.currentlyFocusedInput();
        if (input) scrollRef.current?.scrollResponderScrollNativeHandleToKeyboard(input, 24, true);
      });
      return () => subscription.remove();
    }, [keyboardAware]),
  );

  const content = (
    <View className="flex-1 bg-slate-50 dark:bg-slate-950">
      {backgroundImage ? (
        <Image
          source={backgroundImage}
          resizeMode="cover"
          style={StyleSheet.absoluteFill}
          accessibilityElementsHidden
          importantForAccessibility="no"
        />
      ) : null}
      <ScrollView
        ref={scrollRef}
        className="flex-1"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
        contentContainerStyle={{
          ...(wideWeb ? { width: '100%', maxWidth: 1080, alignSelf: 'center' } : {}),
          paddingHorizontal: padding + Math.max(insets.left, insets.right),
          paddingTop: padding + insets.top,
          paddingBottom: padding + (underTabs ? 0 : insets.bottom),
        }}
      >
        <View className="mb-6 flex-row items-start justify-between">
          <View className="flex-1">
            <Text
              numberOfLines={1}
              className={`${smallTitle ? 'text-xl' : 'text-3xl'} font-bold text-slate-900 dark:text-slate-100`}
            >
              {title}
            </Text>
            {subtitle ? (
              <Text
                className={`mt-1 ${smallTitle ? 'text-sm' : 'text-base'} text-slate-600 dark:text-slate-300`}
              >
                {subtitle}
              </Text>
            ) : null}
          </View>
          {action ? <View className="ml-3">{action}</View> : null}
        </View>
        <View className="mb-4">
          <SyncIndicator />
        </View>
        {loading ? (
          <Text
            accessibilityRole="progressbar"
            className="mb-3 text-sm text-slate-600 dark:text-slate-300"
          >
            Loading your data…
          </Text>
        ) : null}
        {children}
      </ScrollView>
    </View>
  );

  if (!keyboardAware) return content;

  return (
    <KeyboardAvoidingView className="flex-1" behavior="padding">
      {content}
    </KeyboardAvoidingView>
  );
}
