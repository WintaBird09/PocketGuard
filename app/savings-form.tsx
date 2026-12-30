import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Text, TextInput, View } from 'react-native';

import { addSavingsGoalForPeriod, savingsPeriodEndMonth } from '@/src/data/savings';
import { effectiveNow, localDateString } from '@/src/domain/dates';
import { getCurrencyCode } from '@/src/domain/currency';
import { scheduleNotificationRefresh } from '@/src/notifications/schedule';
import { Banner, Button, Chip, monthLabel } from '@/src/ui/controls';
import { DatePickerField } from '@/src/ui/DatePickerField';
import { PageLayout } from '@/src/ui/PageLayout';
import { formatXAF } from '@/src/ui/theme';
import { useDatabase } from '@/src/ui/useDatabase';

export default function SavingsFormScreen() {
  const router = useRouter();
  const { db, householdId, loading, error: dbError } = useDatabase();
  const [name, setName] = useState('');
  const [period, setPeriod] = useState<'month' | 'year'>('month');
  const [amount, setAmount] = useState('');
  const [startDate, setStartDate] = useState(() => localDateString(effectiveNow()));
  const [error, setError] = useState<string | null>(null);

  const startMonth = startDate.slice(0, 7);
  const endMonth = /^\d{4}-(0[1-9]|1[0-2])$/.test(startMonth)
    ? savingsPeriodEndMonth(startMonth, period)
    : '';
  const monthlyAmount = Number(amount.replace(/[\s,]/g, ''));
  const target = monthlyAmount * (period === 'year' ? 12 : 1);
  const validAmount =
    Number.isSafeInteger(monthlyAmount) && monthlyAmount > 0 && Number.isSafeInteger(target);

  const save = () => {
    if (!db || !householdId) return;
    setError(null);
    try {
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(startMonth)) throw new Error('Choose a starting month.');
      if (!validAmount) throw new Error('Enter a positive whole savings amount.');
      addSavingsGoalForPeriod(
        db,
        householdId,
        { name, monthlyAmount, periodType: period },
        startMonth,
      );
      scheduleNotificationRefresh();
      router.back();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save the goal.');
    }
  };

  const input =
    'min-h-12 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-3 text-base text-slate-900 dark:text-slate-100';

  return (
    <PageLayout
      loading={loading}
      title="New savings goal"
      subtitle="Choose a one-month goal or a 12-month savings plan."
      keyboardAware
    >
      {(dbError ?? error) ? <Banner tone="error">{dbError ?? error ?? ''}</Banner> : null}
      <View className="gap-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4">
        <View>
          <Text className="mb-1 text-sm font-semibold text-slate-700 dark:text-slate-200">
            Goal name
          </Text>
          <TextInput
            accessibilityLabel="Goal name"
            placeholder="e.g. Children's fund"
            value={name}
            onChangeText={setName}
            className={input}
          />
        </View>
        <View>
          <Text className="mb-2 text-sm font-semibold text-slate-700 dark:text-slate-200">
            How long?
          </Text>
          <View className="flex-row gap-2">
            <Chip
              label="One month"
              active={period === 'month'}
              onPress={() => setPeriod('month')}
            />
            <Chip label="12 months" active={period === 'year'} onPress={() => setPeriod('year')} />
          </View>
        </View>
        <DatePickerField
          label={period === 'year' ? 'Starting month' : 'Savings month'}
          value={startDate}
          onChange={setStartDate}
          maximumDate={new Date(effectiveNow().getFullYear() + 10, 11, 31)}
          startOnToday
        />
        <View>
          <Text className="mb-1 text-sm font-semibold text-slate-700 dark:text-slate-200">
            {period === 'year' ? 'Amount each month' : 'Amount to save'} ({getCurrencyCode()})
          </Text>
          <TextInput
            accessibilityLabel={period === 'year' ? 'Amount each month' : 'Amount to save'}
            keyboardType="number-pad"
            placeholder="100000"
            value={amount}
            onChangeText={setAmount}
            className={input}
          />
        </View>
        {validAmount && /^\d{4}-(0[1-9]|1[0-2])$/.test(startMonth) ? (
          <Text className="text-sm text-slate-600 dark:text-slate-300">
            {period === 'year'
              ? `${formatXAF(monthlyAmount)} per month from ${monthLabel(startMonth)} to ${monthLabel(endMonth)}. Total planned: ${formatXAF(target)}.`
              : `${formatXAF(target)} planned for ${monthLabel(startMonth)}.`}
          </Text>
        ) : null}
        <Text className="text-xs text-slate-500 dark:text-slate-400">
          This creates a linked savings budget. Money counts as saved only when you record a
          payment.
        </Text>
      </View>
      <View className="mt-5 gap-3">
        <Button label="Create goal" onPress={save} disabled={!db || loading} />
        <Button label="Cancel" variant="outline" onPress={() => router.back()} />
      </View>
    </PageLayout>
  );
}
