import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import { hasActiveDatabase } from '../data/activeDatabase';
import { openAppDatabase } from '../data/db';
import { getLocalDateOverride } from '../domain/dates';

import { getNotificationPermission } from './permissions';
import {
  getPersistedBudgetAlerts,
  getPersistedPaceAlerts,
  getPersistedSavingsAndDebtReminders,
  markPersistedThresholdAlertsScheduled,
} from './persisted-alerts';
import { getPersistedLoanReminders } from './loan-alerts';
import { getPersistedDailySummaries, getPersistedDailySummaryTime } from './daily-summary';
import { scheduleSmartNotificationRefresh, stopSmartNotificationRefresh } from './smartSchedule';
import {
  createDebouncedRescheduler,
  createNotificationScheduler,
  schedulerIdentifier,
  type ScheduleRequest,
} from './scheduler';

const reschedule = createNotificationScheduler({
  getPermission: getNotificationPermission,
  getScheduled: async () =>
    (await Notifications.getAllScheduledNotificationsAsync()).map((request) => ({
      identifier: request.identifier,
      data: request.content.data,
    })),
  getExactAlarmPermission: async () =>
    Platform.OS === 'android'
      ? (await Notifications.getExactAlarmPermissionsAsync()).granted
      : undefined,
  getDailySummaryTime: async () => getPersistedDailySummaryTime(await openAppDatabase()),
  onScheduled: async (alerts) =>
    markPersistedThresholdAlertsScheduled(await openAppDatabase(), alerts),
  cancel: Notifications.cancelScheduledNotificationAsync,
  schedule: (request: ScheduleRequest) => {
    const trigger =
      request.trigger === null
        ? null
        : {
            type: Notifications.SchedulableTriggerInputTypes.DATE,
            date: request.trigger.date,
            channelId: request.trigger.channelId,
            ...(request.trigger.delivery ? { delivery: request.trigger.delivery } : {}),
          };
    return Notifications.scheduleNotificationAsync({
      identifier: request.identifier,
      content: request.content,
      trigger,
    });
  },
});

const enqueueReschedule = createDebouncedRescheduler(
  async () => {
    // A sign-out or account switch can land between the refresh request and this
    // debounced run; without an active database there is nothing to reschedule.
    if (!hasActiveDatabase()) return [];
    const db = await openAppDatabase();
    return [
      ...getPersistedBudgetAlerts(db),
      ...getPersistedPaceAlerts(db),
      ...getPersistedSavingsAndDebtReminders(db),
      ...getPersistedLoanReminders(db),
      ...getPersistedDailySummaries(db),
    ];
  },
  async (alerts) => (hasActiveDatabase() ? reschedule(alerts) : []),
  (error) => {
    if (!hasActiveDatabase()) return; // expected when the run raced a sign-out
    console.error('[notifications] Failed to reschedule alerts.', error);
  },
);

export function scheduleNotificationRefresh(): void {
  if (Platform.OS === 'web' || getLocalDateOverride() !== null || !hasActiveDatabase()) return;
  enqueueReschedule();
  scheduleSmartNotificationRefresh();
}

// Alerts are built from one account's data, so they must not outlive that account's session.
export async function cancelAllNotifications(): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    await Notifications.cancelAllScheduledNotificationsAsync();
  } catch (error) {
    console.error('[notifications] Failed to cancel alerts on sign-out.', error);
  }
}

export async function cancelNotificationsForDeletion(): Promise<void> {
  await Promise.all([enqueueReschedule.cancelAndWait(), stopSmartNotificationRefresh()]);
  if (Platform.OS !== 'web') await Notifications.cancelAllScheduledNotificationsAsync();
}

export { schedulerIdentifier };
