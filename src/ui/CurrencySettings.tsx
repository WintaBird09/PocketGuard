import { Text, View } from 'react-native';

import { CurrencyPicker } from './CurrencyPicker';

export function CurrencySettings() {
  return (
    <View className="mb-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-slate-900">
      <Text className="text-lg font-bold text-slate-900 dark:text-slate-100">Currency</Text>
      <Text className="mt-2 text-sm text-slate-600 dark:text-slate-300">
        Sets the currency label shown with amounts. Existing amounts are not converted.
      </Text>
      <View className="mt-4">
        <CurrencyPicker />
      </View>
    </View>
  );
}
