import { useState, type ReactNode } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Pressable, Text, TextInput, View } from 'react-native';

import type { FundingSource } from '../data/funding';
import { projectSourceBalance } from '../data/funding';
import type { LineKind } from '../data/plan';
import { Button, Chip, monthLabel } from './controls';
import { formatXAF } from './theme';
import { getCurrencyCode } from '../domain/currency';

export type BudgetLineDraft = {
  name: string;
  kind: LineKind;
  amount: number;
  incomeStreamId: string | null;
  savingsGoalId?: string;
  savingsPeriod?: 'month' | 'year';
};

export type SavingsGoalOption = {
  id: string;
  name: string;
  lineId: string | null;
  planned: number;
  incomeStreamId: string | null;
};

const kinds: { value: LineKind; label: string }[] = [
  { value: 'running', label: 'Running costs' },
  { value: 'fixed', label: 'Fixed bills' },
  { value: 'debt', label: 'Debt' },
  { value: 'savings', label: 'Savings' },
  { value: 'misc', label: 'Miscellaneous' },
];

function Field({
  label,
  required,
  error,
  hint,
  children,
}: {
  label: string;
  required?: boolean;
  error?: string | null;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <View className="mb-4">
      <Text className="mb-1.5 text-sm font-semibold text-slate-700 dark:text-slate-200">
        {label}
        {required ? <Text className="text-red-600 dark:text-red-400"> *</Text> : null}
      </Text>
      {children}
      {error ? (
        <Text className="mt-1 text-xs font-medium text-red-700 dark:text-red-400">{error}</Text>
      ) : hint ? (
        <Text className="mt-1 text-xs text-slate-500 dark:text-slate-400">{hint}</Text>
      ) : null}
    </View>
  );
}

const inputClass =
  'min-h-12 rounded-xl border px-3 py-3 text-base text-slate-900 dark:text-slate-100 bg-white dark:bg-slate-900';

export function BudgetLineForm({
  month,
  sources,
  savingsGoals,
  onSubmit,
  onCancel,
}: {
  month: string;
  /** Income sources available this month, with their current balance. */
  sources: FundingSource[];
  savingsGoals: SavingsGoalOption[];
  onSubmit: (draft: BudgetLineDraft) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<LineKind>('running');
  const [amountText, setAmountText] = useState('');
  const [streamId, setStreamId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [savingsType, setSavingsType] = useState<'month' | 'year'>('month');
  const [savingsGoalId, setSavingsGoalId] = useState<string | null>(null);

  const chosenGoal =
    kind === 'savings' ? savingsGoals.find((goal) => goal.id === savingsGoalId) : undefined;
  const duplicate =
    kind === 'savings' && !chosenGoal && name.trim()
      ? savingsGoals.find((goal) => goal.name.trim().toLowerCase() === name.trim().toLowerCase())
      : undefined;
  const choices = sources.filter((source) => source.streamId !== null);
  const selected = choices.find((source) => source.streamId === streamId) ?? null;
  const cleaned = amountText.replace(/[\s,]/g, '');
  const amount = cleaned === '' ? 0 : Number(cleaned);
  const amountValid =
    Number.isSafeInteger(amount) &&
    amount >= 0 &&
    (kind !== 'savings' ||
      Boolean(chosenGoal) ||
      savingsType !== 'year' ||
      Number.isSafeInteger(amount * 12));
  const nameError =
    submitted && !chosenGoal && name.trim() === '' ? 'Enter a name for the budget line.' : null;
  const amountError = !amountValid ? 'Enter a whole amount, 0 or more.' : null;
  const projection = amountValid
    ? projectSourceBalance(choices, chosenGoal ?? null, {
        planned: amount,
        incomeStreamId: streamId,
      })
    : null;
  const over = projection !== null && projection.left < 0;

  return (
    <View className="mb-5 rounded-3xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 p-4">
      <Text className="text-lg font-bold text-slate-900 dark:text-slate-100">New budget line</Text>
      <Text className="mb-4 mt-1 text-xs text-slate-500 dark:text-slate-400">
        Planned for {monthLabel(month)}. Fields marked * are required.
      </Text>

      {!chosenGoal ? (
        <Field label="Line name" required error={nameError}>
          <TextInput
            accessibilityLabel="New line name"
            placeholder="e.g. Groceries"
            placeholderTextColor="#94a3b8"
            value={name}
            onChangeText={setName}
            className={`${inputClass} ${nameError ? 'border-red-400' : 'border-slate-200 dark:border-slate-700'}`}
          />
        </Field>
      ) : null}

      <Field label="Category" hint="Running and miscellaneous lines default to a hard cap.">
        <View className="flex-row flex-wrap gap-2">
          {kinds.map((item) => (
            <Chip
              key={item.value}
              label={item.label}
              active={item.value === kind}
              onPress={() => setKind(item.value)}
            />
          ))}
        </View>
      </Field>

      {kind === 'savings' ? (
        <Field label="Savings goal" hint="Choose an existing goal, or create a new one.">
          <View className="flex-row flex-wrap gap-2">
            <Chip label="New goal" active={!chosenGoal} onPress={() => setSavingsGoalId(null)} />
            {savingsGoals.map((goal) => (
              <Chip
                key={goal.id}
                label={goal.name}
                active={savingsGoalId === goal.id}
                onPress={() => {
                  setSavingsGoalId(goal.id);
                  setAmountText(String(goal.planned));
                  setStreamId(goal.incomeStreamId);
                }}
              />
            ))}
          </View>
          {duplicate ? (
            <View className="mt-3 rounded-xl bg-amber-50 p-3 dark:bg-amber-900/30">
              <Text className="text-sm text-amber-900 dark:text-amber-200">
                A goal named {duplicate.name} already exists. Use it instead of creating a
                duplicate.
              </Text>
              <Chip
                label={`Use ${duplicate.name}`}
                active={false}
                onPress={() => {
                  setSavingsGoalId(duplicate.id);
                  setAmountText(String(duplicate.planned));
                  setStreamId(duplicate.incomeStreamId);
                }}
              />
            </View>
          ) : null}
          {chosenGoal && !chosenGoal.lineId ? (
            <Text className="mt-2 text-sm text-red-700 dark:text-red-400">
              Link this goal to one savings category on the Savings screen first.
            </Text>
          ) : null}
        </Field>
      ) : null}

      {kind === 'savings' && !chosenGoal ? (
        <Field label="Goal period">
          <View className="flex-row gap-2">
            <View className="flex-1">
              <Chip
                label="One month"
                active={savingsType === 'month'}
                onPress={() => setSavingsType('month')}
              />
            </View>
            <View className="flex-1">
              <Chip
                label="12 months"
                active={savingsType === 'year'}
                onPress={() => setSavingsType('year')}
              />
            </View>
          </View>
        </Field>
      ) : null}

      <Field
        label={`Planned amount (${getCurrencyCode()})`}
        error={amountError}
        hint={
          kind === 'savings'
            ? chosenGoal
              ? `Updates the goal's target for ${monthLabel(month)}.`
              : savingsType === 'year'
                ? `Plans this amount each month for 12 months. Total: ${formatXAF(amount * 12)}.`
                : `Plans this amount for ${monthLabel(month)}.`
            : undefined
        }
      >
        <TextInput
          accessibilityLabel="Planned amount"
          placeholder="0"
          placeholderTextColor="#94a3b8"
          keyboardType="number-pad"
          value={amountText}
          onChangeText={setAmountText}
          className={`${inputClass} ${amountError ? 'border-red-400' : 'border-slate-200 dark:border-slate-700'}`}
        />
      </Field>

      <Field
        label="Funded by (income source)"
        hint={
          kind === 'savings' && !chosenGoal && savingsType === 'year'
            ? `Applies to ${monthLabel(month)}; choose the source for later months on the Budget screen.`
            : 'Sources with income or budgets in this month.'
        }
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Choose income source"
          accessibilityState={{ expanded: open }}
          onPress={() => setOpen((current) => !current)}
          className="min-h-12 flex-row items-center justify-between rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-3"
        >
          <Text
            className={`text-base ${selected ? 'font-semibold text-slate-900 dark:text-slate-100' : 'text-slate-500 dark:text-slate-400'}`}
          >
            {selected ? selected.name : 'No income source'}
          </Text>
          <Ionicons
            name={open ? 'chevron-up' : 'chevron-down'}
            size={18}
            className="text-slate-500 dark:text-slate-400"
          />
        </Pressable>
        {open ? (
          <View className="mt-1 overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700">
            {[null, ...choices].map((source) => {
              const active = (source?.streamId ?? null) === streamId;
              return (
                <Pressable
                  key={source?.streamId ?? 'none'}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => {
                    setStreamId(source?.streamId ?? null);
                    setOpen(false);
                  }}
                  className={`min-h-12 flex-row items-center justify-between px-3 py-3 ${
                    active ? 'bg-emerald-50 dark:bg-emerald-900/30' : 'bg-white dark:bg-slate-900'
                  }`}
                >
                  <Text className="font-semibold text-slate-900 dark:text-slate-100">
                    {source ? source.name : 'No income source'}
                  </Text>
                  {source ? (
                    <Text
                      className={`text-xs font-semibold ${source.left < 0 ? 'text-red-700 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'}`}
                    >
                      {formatXAF(source.left)} left
                    </Text>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        ) : null}
      </Field>

      {selected && projection ? (
        <View
          accessibilityLiveRegion="polite"
          className={`mb-4 rounded-2xl border p-3 ${
            over
              ? 'border-red-300 bg-red-50 dark:border-red-800 dark:bg-red-900/30'
              : 'border-emerald-200 bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-900/30'
          }`}
        >
          <Text className="text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">
            {selected.name} balance
          </Text>
          <View className="mt-2 flex-row justify-between">
            <Text className="text-sm text-slate-700 dark:text-slate-200">Available income</Text>
            <Text className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {formatXAF(selected.available)}
            </Text>
          </View>
          <View className="mt-1 flex-row justify-between">
            <Text className="text-sm text-slate-700 dark:text-slate-200">Already budgeted</Text>
            <Text className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              − {formatXAF(selected.budgeted)}
            </Text>
          </View>
          <View className="mt-1 flex-row justify-between">
            <Text className="text-sm text-slate-700 dark:text-slate-200">This line</Text>
            <Text className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              − {formatXAF(amountValid ? amount : 0)}
            </Text>
          </View>
          <View className="mt-2 flex-row justify-between border-t border-slate-200 pt-2 dark:border-slate-700">
            <Text className="text-sm font-bold text-slate-900 dark:text-slate-100">
              {over ? 'Over by' : 'Balance left'}
            </Text>
            <Text
              className={`text-base font-extrabold ${over ? 'text-red-700 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'}`}
            >
              {formatXAF(Math.abs(projection.left))}
            </Text>
          </View>
        </View>
      ) : null}

      <View className="flex-row gap-3">
        <View className="flex-1">
          <Button label="Cancel" variant="outline" onPress={onCancel} />
        </View>
        <View className="flex-1">
          <Button
            label="Save line"
            disabled={
              !amountValid ||
              Boolean(duplicate) ||
              Boolean(chosenGoal && !chosenGoal.lineId) ||
              (kind === 'savings' && !chosenGoal && amount <= 0)
            }
            onPress={() => {
              setSubmitted(true);
              if ((!chosenGoal && name.trim() === '') || !amountValid || duplicate) return;
              if (kind === 'savings') {
                if (chosenGoal && !chosenGoal.lineId) return;
                onSubmit({
                  name: chosenGoal?.name ?? name,
                  kind,
                  amount,
                  incomeStreamId: streamId,
                  savingsGoalId: chosenGoal?.id,
                  savingsPeriod: chosenGoal ? undefined : savingsType,
                });
                return;
              }
              onSubmit({ name, kind, amount, incomeStreamId: streamId });
            }}
          />
        </View>
      </View>
    </View>
  );
}
