import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';

import { openAppDatabase, type DatabaseLike } from '@/src/data/db';
import { getActiveHouseholdId } from '@/src/data/household';
import { subscribeLocalDateOverride } from '@/src/domain/dates';
import { useCurrency } from '@/src/ui/CurrencyProvider';
import { useAuth } from '@/src/auth/AuthProvider';

export type DatabaseState = {
  db: DatabaseLike | null;
  householdId: string;
  loading: boolean;
  error: string | null;
  /** Increments whenever the screen regains focus or `refresh` is called. */
  tick: number;
  refresh: () => void;
};

export function useDatabase(): DatabaseState {
  useCurrency(); // re-render when the currency label changes
  useAuth(); // re-read the household after account bootstrap changes its ID
  const [db, setDb] = useState<DatabaseLike | null>(null);
  let householdId = '';
  let householdError: string | null = null;
  if (db) {
    try {
      householdId = getActiveHouseholdId(db);
    } catch (cause) {
      householdError = cause instanceof Error ? cause.message : 'Unable to open your household.';
    }
  }
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let active = true;
    openAppDatabase()
      .then((database) => {
        getActiveHouseholdId(database);
        if (!active) return;
        setDb(database);
      })
      .catch((cause: unknown) => {
        if (active)
          setError(cause instanceof Error ? cause.message : 'Unable to open the database.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(
    () =>
      subscribeLocalDateOverride(() => {
        setTick((current) => current + 1);
      }),
    [],
  );

  useFocusEffect(
    useCallback(() => {
      setTick((current) => current + 1);
    }, []),
  );

  const refresh = useCallback(() => setTick((current) => current + 1), []);
  return { db, householdId, loading, error: error ?? householdError, tick, refresh };
}
