import { describe, expect, it, vi } from 'vitest';

import {
  databaseNameForUser,
  legacyDatabaseName,
  type KeyValueStore,
} from '../data/activeDatabase';
import {
  clearPendingDeletion,
  completeAccountDeletion,
  readPendingDeletion,
  savePendingDeletion,
} from './accountDeletion';

const userId = 'a1000000-0000-4000-8000-000000000001';

function memoryStore(): KeyValueStore {
  const data = new Map<string, string>();
  return {
    get: async (key) => data.get(key) ?? null,
    set: async (key, value) => void data.set(key, value),
    remove: async (key) => void data.delete(key),
  };
}

describe('account deletion recovery', () => {
  it('persists and clears the server-confirmed stage across restarts', async () => {
    const store = memoryStore();
    const pending = { userId, databaseName: legacyDatabaseName, serverConfirmed: false };
    await savePendingDeletion(store, pending);
    expect(await readPendingDeletion(store)).toEqual(pending);
    await savePendingDeletion(store, { ...pending, serverConfirmed: true });
    expect(await readPendingDeletion(store)).toEqual({ ...pending, serverConfirmed: true });
    await clearPendingDeletion(store);
    expect(await readPendingDeletion(store)).toBeNull();
  });

  it('rejects a recovery record pointing to another account database', async () => {
    const store = memoryStore();
    await savePendingDeletion(store, {
      userId,
      databaseName: databaseNameForUser('b2000000-0000-4000-8000-000000000002'),
      serverConfirmed: false,
    });
    await expect(readPendingDeletion(store)).rejects.toThrow('Invalid deletion recovery data');
  });

  it('does not erase local data when remote deletion fails', async () => {
    const steps = {
      deleteRemote: vi.fn().mockRejectedValue(new Error('offline')),
      saveConfirmed: vi.fn(),
      eraseLocal: vi.fn(),
    };
    await expect(
      completeAccountDeletion(
        { userId, databaseName: legacyDatabaseName, serverConfirmed: false },
        steps,
      ),
    ).rejects.toThrow('offline');
    expect(steps.saveConfirmed).not.toHaveBeenCalled();
    expect(steps.eraseLocal).not.toHaveBeenCalled();
  });

  it('records server confirmation before local cleanup and resumes without calling the server', async () => {
    const order: string[] = [];
    const steps = {
      deleteRemote: vi.fn(async () => {
        order.push('remote');
      }),
      saveConfirmed: vi.fn(async () => {
        order.push('confirmed');
      }),
      eraseLocal: vi.fn(async () => {
        order.push('local');
      }),
    };
    const pending = { userId, databaseName: legacyDatabaseName, serverConfirmed: false };
    await completeAccountDeletion(pending, steps);
    expect(order).toEqual(['remote', 'confirmed', 'local']);
    expect(steps.saveConfirmed).toHaveBeenCalledWith({ ...pending, serverConfirmed: true });
    order.length = 0;
    await completeAccountDeletion({ ...pending, serverConfirmed: true }, steps);
    expect(order).toEqual(['local']);
  });
});
