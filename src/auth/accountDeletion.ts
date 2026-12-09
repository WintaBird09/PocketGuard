import {
  databaseNameForUser,
  legacyDatabaseName,
  type KeyValueStore,
} from '../data/activeDatabase';

const pendingDeletionKey = 'pg.account-deletion.pending';

export type PendingAccountDeletion = {
  userId: string;
  databaseName: string;
  serverConfirmed: boolean;
};

export async function readPendingDeletion(
  store: KeyValueStore,
): Promise<PendingAccountDeletion | null> {
  const raw = await store.get(pendingDeletionKey);
  if (raw === null) return null;
  const value: unknown = JSON.parse(raw);
  if (typeof value !== 'object' || value === null)
    throw new Error('Invalid deletion recovery data.');
  const record = value as Record<string, unknown>;
  if (
    typeof record.userId !== 'string' ||
    typeof record.databaseName !== 'string' ||
    typeof record.serverConfirmed !== 'boolean' ||
    (record.databaseName !== legacyDatabaseName &&
      record.databaseName !== databaseNameForUser(record.userId))
  ) {
    throw new Error('Invalid deletion recovery data.');
  }
  // Validate the ID even for the legacy database name.
  databaseNameForUser(record.userId);
  return {
    userId: record.userId,
    databaseName: record.databaseName,
    serverConfirmed: record.serverConfirmed,
  };
}

export async function savePendingDeletion(
  store: KeyValueStore,
  pending: PendingAccountDeletion,
): Promise<void> {
  await store.set(pendingDeletionKey, JSON.stringify(pending));
}

export async function clearPendingDeletion(store: KeyValueStore): Promise<void> {
  if (!store.remove) throw new Error('Device storage cannot clear deletion recovery data.');
  await store.remove(pendingDeletionKey);
}

export async function completeAccountDeletion(
  pending: PendingAccountDeletion,
  steps: {
    deleteRemote: (userId: string) => Promise<void>;
    saveConfirmed: (pending: PendingAccountDeletion) => Promise<void>;
    eraseLocal: (pending: PendingAccountDeletion) => Promise<void>;
  },
): Promise<void> {
  if (!pending.serverConfirmed) {
    await steps.deleteRemote(pending.userId);
    pending = { ...pending, serverConfirmed: true };
    await steps.saveConfirmed(pending);
  }
  await steps.eraseLocal(pending);
}
