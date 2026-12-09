import type { DatabaseLike } from '@/src/data/db';
import { settings } from '../data/repos';
import { initialHouseholdId } from '../data/seed';

export type LocalHousehold = {
  id: string;
  name: string;
  currency: string;
  monthStartDay: number;
};

export type HouseholdBootstrapApi = {
  createHousehold: (household: LocalHousehold) => Promise<string>;
};

export function readLocalHousehold(db: DatabaseLike): LocalHousehold {
  const row = db
    .prepare?.(
      `SELECT id, name, currency, month_start_day
       FROM households
       WHERE deleted_at IS NULL
       ORDER BY created_at
       LIMIT 1;`,
    )
    .get();

  if (
    !row ||
    typeof row.id !== 'string' ||
    typeof row.name !== 'string' ||
    typeof row.currency !== 'string' ||
    typeof row.month_start_day !== 'number'
  ) {
    throw new Error('The local household is not ready to link to your account.');
  }

  return {
    id: row.id,
    name: row.name,
    currency: row.currency,
    monthStartDay: row.month_start_day,
  };
}

export function householdMappingKey(localHouseholdId: string, userId: string): string {
  return `remote-household:${userId}:${localHouseholdId}`;
}

const householdOwnedTables = [
  'budget_lines',
  'income_streams',
  'allocations',
  'transactions',
  'momo_imports',
  'debts',
  'savings_goals',
  'savings_commitments',
  'settings',
  'loans',
  'loan_installments',
  'loan_payments',
  'sync_state',
  'outbox',
] as const;

// Earlier versions could keep writing to the original ID after it was re-keyed.
export function repairOriginalHousehold(db: DatabaseLike, userId: string): void {
  if (!db.prepare || !db.transaction) {
    throw new Error('Database does not support household recovery.');
  }
  const prepare = db.prepare.bind(db);
  const prefix = `remote-household:${userId}:`;
  const foreignMapping = prepare(
    `SELECT table_name FROM sync_state
     WHERE table_name LIKE 'remote-household:%' AND substr(table_name, 1, ?) <> ?
       AND deleted_at IS NULL LIMIT 1;`,
  ).get(prefix.length, prefix);
  if (foreignMapping) {
    throw new Error('This local data belongs to a different account and cannot be recovered.');
  }
  const mappings = prepare(
    `SELECT table_name, household_id FROM sync_state
     WHERE substr(table_name, 1, ?) = ? AND deleted_at IS NULL;`,
  ).all(prefix.length, prefix);
  const canonical = mappings.filter(
    (row) =>
      typeof row.household_id === 'string' &&
      row.table_name === householdMappingKey(row.household_id, userId) &&
      isUuid(row.household_id),
  );
  if (canonical.length === 0) return;
  if (canonical.length !== 1) throw new Error('Multiple account household mappings need review.');
  const remoteHouseholdId = String(canonical[0].household_id);
  if (
    !prepare('SELECT id FROM households WHERE id = ? AND deleted_at IS NULL;').get(
      remoteHouseholdId,
    )
  ) {
    throw new Error('The linked household is missing from this device.');
  }
  const anotherHousehold = prepare(
    'SELECT id FROM households WHERE id NOT IN (?, ?) AND deleted_at IS NULL LIMIT 1;',
  ).get(initialHouseholdId, remoteHouseholdId);
  if (anotherHousehold) throw new Error('Multiple local households need review before recovery.');

  db.transaction(() => {
    const sourceSettings = prepare(
      `SELECT id, key, value, updated_at, deleted_at FROM settings
       WHERE household_id = ? ORDER BY updated_at, id;`,
    ).all(initialHouseholdId);
    for (const source of sourceSettings) {
      if (typeof source.id !== 'string' || typeof source.key !== 'string') {
        throw new Error('Unable to recover an invalid account setting.');
      }
      const target = source.deleted_at
        ? undefined
        : prepare(
            `SELECT id, value, updated_at FROM settings
             WHERE household_id = ? AND key = ? AND deleted_at IS NULL
             ORDER BY updated_at DESC LIMIT 1;`,
          ).get(remoteHouseholdId, source.key);
      if (!target) {
        prepare('UPDATE settings SET household_id = ? WHERE id = ?;').run(
          remoteHouseholdId,
          source.id,
        );
        continue;
      }
      const sourceTime = Date.parse(String(source.updated_at));
      const targetTime = Date.parse(String(target.updated_at));
      if (!Number.isFinite(sourceTime) || !Number.isFinite(targetTime)) {
        throw new Error('Unable to determine which account setting is newer.');
      }
      if (sourceTime === targetTime && source.value !== target.value) {
        throw new Error('Conflicting account settings need review before recovery.');
      }
      if (sourceTime > targetTime && source.value !== target.value) {
        settings.set(db, remoteHouseholdId, source.key, String(source.value ?? ''));
      }
      prepare("DELETE FROM outbox WHERE table_name = 'settings' AND row_id = ?;").run(source.id);
      prepare('DELETE FROM settings WHERE id = ?;').run(source.id);
    }

    prepare("DELETE FROM outbox WHERE table_name = 'households' AND row_id = ?;").run(
      initialHouseholdId,
    );
    for (const table of householdOwnedTables) {
      if (table === 'settings') continue;
      prepare(`UPDATE ${table} SET household_id = ? WHERE household_id = ?;`).run(
        remoteHouseholdId,
        initialHouseholdId,
      );
    }
    prepare('DELETE FROM households WHERE id = ?;').run(initialHouseholdId);
  })();
}

export async function ensureRemoteHouseholdMapping(
  db: DatabaseLike,
  userId: string,
  api: HouseholdBootstrapApi,
): Promise<string> {
  if (!db.prepare || !db.transaction) {
    throw new Error('Database does not support household mapping.');
  }
  const prepare = db.prepare.bind(db);
  const transaction = db.transaction.bind(db);

  const foreignMapping = prepare(
    `SELECT table_name FROM sync_state
     WHERE table_name LIKE 'remote-household:%' AND table_name NOT LIKE ? AND deleted_at IS NULL
     LIMIT 1;`,
  ).get(`remote-household:${userId}:%`);
  if (foreignMapping) {
    throw new Error(
      'This local data belongs to a different account and cannot be linked to yours.',
    );
  }

  const localHousehold = readLocalHousehold(db);
  const mappingKey = householdMappingKey(localHousehold.id, userId);
  const existingMapping = prepare(
    'SELECT household_id FROM sync_state WHERE table_name = ? AND deleted_at IS NULL;',
  ).get(mappingKey);

  if (typeof existingMapping?.household_id === 'string') {
    rekeyLocalHousehold(
      prepare,
      transaction,
      localHousehold.id,
      userId,
      existingMapping.household_id,
    );
    return existingMapping.household_id;
  }

  const remoteHouseholdId = await api.createHousehold(localHousehold);
  if (!isUuid(remoteHouseholdId)) {
    throw new Error('Supabase returned an invalid household ID.');
  }

  rekeyLocalHousehold(prepare, transaction, localHousehold.id, userId, remoteHouseholdId);
  return remoteHouseholdId;
}

function rekeyLocalHousehold(
  prepare: NonNullable<DatabaseLike['prepare']>,
  transaction: NonNullable<DatabaseLike['transaction']>,
  localHouseholdId: string,
  userId: string,
  remoteHouseholdId: string,
): void {
  const timestamp = new Date().toISOString();
  const originalMappingKey = householdMappingKey(localHouseholdId, userId);
  const remoteMappingKey = householdMappingKey(remoteHouseholdId, userId);

  transaction(() => {
    const rootHousehold = prepare(
      'SELECT id FROM households WHERE id = ? AND deleted_at IS NULL LIMIT 1;',
    ).get(localHouseholdId);
    if (!rootHousehold) {
      const completedMapping = prepare(
        'SELECT household_id FROM sync_state WHERE table_name = ? AND deleted_at IS NULL LIMIT 1;',
      ).get(remoteMappingKey);
      if (completedMapping?.household_id === remoteHouseholdId) return;
      throw new Error('The local household changed before it could be linked.');
    }

    const conflictingHousehold = prepare(
      'SELECT id FROM households WHERE id = ? AND id != ? LIMIT 1;',
    ).get(remoteHouseholdId, localHouseholdId);
    if (conflictingHousehold) {
      throw new Error('The server household ID already belongs to another local household.');
    }

    prepare('UPDATE households SET id = ? WHERE id = ?;').run(remoteHouseholdId, localHouseholdId);
    prepare('UPDATE households SET household_id = ? WHERE household_id = ?;').run(
      remoteHouseholdId,
      localHouseholdId,
    );

    for (const table of householdOwnedTables) {
      prepare(`UPDATE ${table} SET household_id = ? WHERE household_id = ?;`).run(
        remoteHouseholdId,
        localHouseholdId,
      );
    }

    prepare(
      `UPDATE outbox
       SET row_id = ?
       WHERE household_id = ?
         AND table_name = 'households'
         AND row_id = ?;`,
    ).run(remoteHouseholdId, remoteHouseholdId, localHouseholdId);

    const priorMapping = prepare(
      'SELECT household_id FROM sync_state WHERE table_name = ? AND deleted_at IS NULL LIMIT 1;',
    ).get(originalMappingKey);
    const conflictingMapping =
      originalMappingKey === remoteMappingKey
        ? undefined
        : prepare(
            'SELECT household_id FROM sync_state WHERE table_name = ? AND deleted_at IS NULL LIMIT 1;',
          ).get(remoteMappingKey);

    if (conflictingMapping) {
      throw new Error('A server household mapping already exists for this user and household.');
    }

    if (priorMapping) {
      prepare(
        `UPDATE sync_state
         SET table_name = ?, household_id = ?, last_pull_at = ?, updated_at = ?, deleted_at = NULL
         WHERE table_name = ?;`,
      ).run(remoteMappingKey, remoteHouseholdId, timestamp, timestamp, originalMappingKey);
    } else {
      prepare(
        `INSERT INTO sync_state
          (table_name, household_id, last_pull_at, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, NULL);`,
      ).run(remoteMappingKey, remoteHouseholdId, timestamp, timestamp, timestamp);
    }
  })();
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
