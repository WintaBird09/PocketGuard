import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';

import { eraseDatabaseContents, runMigrations, type DatabaseLike } from './db';
import { tableDefinitions } from './schema';

function fixture() {
  const raw = new Database(':memory:');
  const db: DatabaseLike = {
    exec: (sql) => {
      raw.exec(sql);
    },
    prepare: (sql) => {
      const statement = raw.prepare(sql);
      return {
        run: (...args) => statement.run(...args),
        get: (...args) => statement.get(...args) as Record<string, unknown> | undefined,
        all: (...args) => statement.all(...args) as Record<string, unknown>[],
      };
    },
    transaction: (fn) => raw.transaction(fn),
  };
  runMigrations(db);
  raw.exec(`
    INSERT INTO households (id, household_id, name) VALUES ('h', 'h', 'Private');
    INSERT INTO transactions (id, household_id, occurred_at, amount, direction, note)
      VALUES ('t', 'h', '2026-01-01', 10, 'expense', 'private');
    INSERT INTO momo_imports (id, household_id, source, parsed_json, raw_sms)
      VALUES ('m', 'h', 'sms', '{}', 'private');
    INSERT INTO outbox (id, household_id, table_name, row_id, op)
      VALUES ('o', 'h', 'transactions', 't', 'upsert');
  `);
  return { raw, db };
}

describe('local account deletion', () => {
  it('erases all account tables including offline SMS and queued writes', () => {
    const { raw, db } = fixture();
    eraseDatabaseContents(db);
    for (const table of tableDefinitions) {
      expect(raw.prepare(`SELECT COUNT(*) AS count FROM "${table.name}"`).get()).toEqual({
        count: 0,
      });
    }
    raw.close();
  });

  it('rolls back all table deletions when one fails', () => {
    const { raw, db } = fixture();
    raw.exec(`CREATE TRIGGER reject_delete BEFORE DELETE ON transactions
      BEGIN SELECT RAISE(ABORT, 'delete failed'); END;`);
    expect(() => eraseDatabaseContents(db)).toThrow('delete failed');
    expect(raw.prepare('SELECT COUNT(*) AS count FROM households').get()).toEqual({ count: 1 });
    expect(raw.prepare('SELECT COUNT(*) AS count FROM transactions').get()).toEqual({ count: 1 });
    raw.close();
  });
});
