import type { DatabaseLike } from './db';
import {
  assertMonthKey,
  assertWholeAmount,
  inTransaction,
  newId,
  requirePrepared,
} from './household';
import { appendOutboxEntry, settings } from './repos';

export const plannedIncomeKey = 'planned_income';

export type PlanLine = {
  id: string;
  name: string;
  kind: string;
  hardCap: boolean;
  archived: boolean;
  planned: number;
  spent: number;
  incomeStreamId: string | null;
};

export type MonthPlan = {
  month: string;
  income: number;
  plannedOut: number;
  flexible: number;
  plannedSavings: number;
  lines: PlanLine[];
};

const lineKinds = ['running', 'fixed', 'debt', 'savings', 'misc'] as const;
export type LineKind = (typeof lineKinds)[number];

export function defaultHardCap(kind: string): boolean {
  return kind === 'running' || kind === 'misc';
}

export function previousMonth(month: string): string {
  assertMonthKey(month);
  const [year, monthNumber] = month.split('-').map(Number);
  const date = new Date(Date.UTC(year, monthNumber - 2, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function nextMonth(month: string): string {
  assertMonthKey(month);
  const [year, monthNumber] = month.split('-').map(Number);
  const date = new Date(Date.UTC(year, monthNumber, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function listPlanMonths(db: DatabaseLike, householdId: string, current: string): string[] {
  const rows = requirePrepared(db)(
    `SELECT DISTINCT month FROM allocations WHERE household_id = ? AND deleted_at IS NULL;`,
  ).all(householdId);
  const months = new Set<string>([current, ...rows.map((row) => String(row.month))]);
  return [...months].sort();
}

export function getPlannedIncome(db: DatabaseLike, householdId: string): number | null {
  const value = settings.get(db, householdId, plannedIncomeKey);
  if (value === null || value === '') return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

export function setPlannedIncome(db: DatabaseLike, householdId: string, amount: number): void {
  assertWholeAmount(amount, true);
  settings.set(db, householdId, plannedIncomeKey, amount);
}

export function getMonthPlan(
  db: DatabaseLike,
  householdId: string,
  month: string,
  includeArchived = false,
): MonthPlan {
  assertMonthKey(month);
  const prepare = requirePrepared(db);
  const rows = prepare(
    `SELECT bl.id, bl.name, bl.kind, bl.hard_cap, bl.archived,
        COALESCE(a.planned_amount, 0) AS planned,
        a.income_stream_id,
        COALESCE((SELECT SUM(t.amount) FROM transactions t
          WHERE t.household_id = bl.household_id AND t.line_id = bl.id
            AND t.direction IN ('expense', 'savings') AND t.status = 'confirmed'
            AND t.deleted_at IS NULL AND substr(t.occurred_at, 1, 7) = ?), 0) AS spent
       FROM budget_lines bl
       LEFT JOIN allocations a
         ON a.line_id = bl.id AND a.household_id = bl.household_id
        AND a.month = ? AND a.deleted_at IS NULL
      WHERE bl.household_id = ? AND bl.deleted_at IS NULL ${includeArchived ? '' : 'AND bl.archived = 0'}
      ORDER BY bl.archived, bl.sort_order, bl.name;`,
  ).all(month, month, householdId);

  const lines: PlanLine[] = rows.map((row) => ({
    id: String(row.id),
    name: String(row.name),
    kind: String(row.kind),
    hardCap: Boolean(row.hard_cap),
    archived: Boolean(row.archived),
    planned: Number(row.planned),
    spent: Number(row.spent),
    incomeStreamId: typeof row.income_stream_id === 'string' ? String(row.income_stream_id) : null,
  }));
  const active = lines.filter((line) => !line.archived);
  const plannedOut = active.reduce((sum, line) => sum + line.planned, 0);
  const recordedIncome = Number(
    prepare(
      `SELECT COALESCE(SUM(amount), 0) AS total FROM transactions
        WHERE household_id = ? AND direction = 'income' AND status = 'confirmed'
          AND deleted_at IS NULL AND substr(occurred_at, 1, 7) = ?;`,
    ).get(householdId, month)?.total ?? 0,
  );
  const income = getPlannedIncome(db, householdId) ?? recordedIncome;
  const flexible = income - plannedOut;
  const savingsLines = active
    .filter((line) => line.kind === 'savings')
    .reduce((sum, line) => sum + line.planned, 0);

  return {
    month,
    income,
    plannedOut,
    flexible,
    plannedSavings: savingsLines + Math.max(0, flexible),
    lines,
  };
}

export function setAllocation(
  db: DatabaseLike,
  householdId: string,
  lineId: string,
  month: string,
  amount: number,
  incomeStreamId?: string | null,
): void {
  assertMonthKey(month);
  assertWholeAmount(amount, true);
  inTransaction(db, () => writeAllocation(db, householdId, lineId, month, amount, incomeStreamId));
}

function writeAllocation(
  db: DatabaseLike,
  householdId: string,
  lineId: string,
  month: string,
  amount: number,
  incomeStreamId?: string | null,
): void {
  const prepare = requirePrepared(db);
  const line = prepare(
    'SELECT id FROM budget_lines WHERE id = ? AND household_id = ? AND deleted_at IS NULL;',
  ).get(lineId, householdId);
  if (!line) throw new Error('Budget line was not found.');
  if (incomeStreamId) {
    const stream = prepare(
      'SELECT id FROM income_streams WHERE id = ? AND household_id = ? AND deleted_at IS NULL;',
    ).get(incomeStreamId, householdId);
    if (!stream) throw new Error('Income source was not found.');
  }

  const now = new Date().toISOString();
  const existing = prepare(
    `SELECT id, planned_amount FROM allocations
      WHERE household_id = ? AND line_id = ? AND month = ? AND deleted_at IS NULL LIMIT 1;`,
  ).get(householdId, lineId, month);
  let id: string;
  if (existing) {
    id = String(existing.id);
    if (incomeStreamId === undefined) {
      prepare('UPDATE allocations SET planned_amount = ?, updated_at = ? WHERE id = ?;').run(
        amount,
        now,
        id,
      );
    } else {
      prepare(
        'UPDATE allocations SET planned_amount = ?, income_stream_id = ?, updated_at = ? WHERE id = ?;',
      ).run(amount, incomeStreamId, now, id);
    }
  } else {
    id = newId();
    prepare(
      `INSERT INTO allocations
        (id, household_id, line_id, month, planned_amount, income_stream_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?);`,
    ).run(id, householdId, lineId, month, amount, incomeStreamId ?? null, now, now);
  }
  appendOutboxEntry(db, householdId, 'allocations', id, 'upsert');
  if (!existing || Number(existing.planned_amount) !== amount || incomeStreamId === undefined) {
    syncSavingsTarget(db, householdId, lineId, month, amount, now);
  }
}

function syncSavingsTarget(
  db: DatabaseLike,
  householdId: string,
  lineId: string,
  month: string,
  amount: number,
  now: string,
): void {
  const prepare = requirePrepared(db);
  const goals = prepare(
    `SELECT DISTINCT sg.id, sg.period_type, sg.start_month, sg.due_date
     FROM savings_goals sg
     WHERE sg.household_id = ? AND sg.deleted_at IS NULL
       AND (sg.line_id = ? OR EXISTS (
         SELECT 1 FROM savings_commitments sc
         WHERE sc.household_id = sg.household_id AND sc.goal_id = sg.id
           AND sc.line_id = ? AND sc.deleted_at IS NULL
       ));`,
  ).all(householdId, lineId, lineId);
  if (goals.length === 0) return;
  if (goals.length !== 1 || typeof goals[0].id !== 'string') {
    throw new Error('This savings category is linked to multiple goals. Resolve the links first.');
  }
  const goal = goals[0];
  const goalId = goal.id;
  if (typeof goalId !== 'string') throw new Error('Invalid savings goal.');
  const rows = prepare(
    `SELECT id, planned_amount FROM savings_commitments
     WHERE household_id = ? AND goal_id = ? AND month = ? AND deleted_at IS NULL;`,
  ).all(householdId, goalId, month);
  if (rows.length > 1) throw new Error('Multiple savings targets exist for this month.');
  const existing = rows[0];
  if (existing && typeof existing.id !== 'string') throw new Error('Invalid savings target.');
  if (existing && Number(existing.planned_amount) === amount) return;
  if (!existing && amount === 0) return;
  const id = existing ? String(existing.id) : newId();
  if (existing) {
    prepare(
      'UPDATE savings_commitments SET planned_amount = ?, updated_at = ? WHERE id = ? AND household_id = ?;',
    ).run(amount, now, id, householdId);
  } else {
    prepare(
      `INSERT INTO savings_commitments
       (id, household_id, goal_id, line_id, month, planned_amount, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?);`,
    ).run(id, householdId, goalId, lineId, month, amount, now, now);
  }
  appendOutboxEntry(db, householdId, 'savings_commitments', id, 'upsert');
  if (
    goal.period_type &&
    typeof goal.start_month === 'string' &&
    typeof goal.due_date === 'string'
  ) {
    const total = prepare(
      `SELECT COALESCE(SUM(planned_amount), 0) AS total FROM savings_commitments
       WHERE household_id = ? AND goal_id = ? AND deleted_at IS NULL AND month BETWEEN ? AND ?;`,
    ).get(householdId, goalId, goal.start_month, goal.due_date.slice(0, 7));
    prepare(
      'UPDATE savings_goals SET target_amount = ?, updated_at = ? WHERE id = ? AND household_id = ?;',
    ).run(Number(total?.total ?? 0), now, goalId, householdId);
    appendOutboxEntry(db, householdId, 'savings_goals', goalId, 'upsert');
  }
}

// Copies planned amounts into `to` for every active line that has no allocation there yet.
export function copyForward(
  db: DatabaseLike,
  householdId: string,
  from: string,
  to: string,
): number {
  assertMonthKey(from);
  assertMonthKey(to);
  if (from === to) throw new Error('Choose two different months.');
  return inTransaction(db, () => {
    const prepare = requirePrepared(db);
    const rows = prepare(
      `SELECT src.line_id, src.planned_amount, src.income_stream_id FROM allocations src
         JOIN budget_lines bl ON bl.id = src.line_id AND bl.household_id = src.household_id
        WHERE src.household_id = ? AND src.month = ? AND src.deleted_at IS NULL
          AND bl.deleted_at IS NULL AND bl.archived = 0
          AND NOT EXISTS (SELECT 1 FROM allocations dst
                           WHERE dst.household_id = src.household_id AND dst.line_id = src.line_id
                             AND dst.month = ? AND dst.deleted_at IS NULL);`,
    ).all(householdId, from, to);
    for (const row of rows) {
      writeAllocation(
        db,
        householdId,
        String(row.line_id),
        to,
        Number(row.planned_amount),
        typeof row.income_stream_id === 'string' ? String(row.income_stream_id) : null,
      );
    }
    return rows.length;
  });
}

export function addBudgetLine(
  db: DatabaseLike,
  householdId: string,
  draft: {
    name: string;
    kind: LineKind;
    hardCap?: boolean;
    month?: string;
    amount?: number;
    incomeStreamId?: string | null;
  },
): string {
  const name = draft.name.trim();
  if (!name) throw new Error('Enter a name for the budget line.');
  if (!lineKinds.includes(draft.kind)) throw new Error('Choose a valid line type.');
  const amount = draft.amount ?? 0;
  assertWholeAmount(amount, true);
  if (draft.month) assertMonthKey(draft.month);
  if ((amount > 0 || draft.incomeStreamId) && !draft.month) {
    throw new Error('Choose a month for the planned amount.');
  }
  return inTransaction(db, () => {
    const prepare = requirePrepared(db);
    const duplicate = prepare(
      `SELECT 1 AS found FROM budget_lines
        WHERE household_id = ? AND deleted_at IS NULL AND archived = 0 AND lower(name) = lower(?);`,
    ).get(householdId, name);
    if (duplicate) throw new Error('A budget line with this name already exists.');
    const next = Number(
      prepare(
        'SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM budget_lines WHERE household_id = ?;',
      ).get(householdId)?.next ?? 0,
    );
    const id = newId();
    const now = new Date().toISOString();
    prepare(
      `INSERT INTO budget_lines (id, household_id, name, kind, hard_cap, sort_order, archived, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?);`,
    ).run(
      id,
      householdId,
      name,
      draft.kind,
      (draft.hardCap ?? defaultHardCap(draft.kind)) ? 1 : 0,
      next,
      now,
      now,
    );
    appendOutboxEntry(db, householdId, 'budget_lines', id, 'create');
    if (draft.month && (amount > 0 || draft.incomeStreamId)) {
      writeAllocation(db, householdId, id, draft.month, amount, draft.incomeStreamId ?? null);
    }
    return id;
  });
}

function updateLine(
  db: DatabaseLike,
  householdId: string,
  lineId: string,
  assignment: string,
  value: unknown,
): void {
  inTransaction(db, () => {
    const now = new Date().toISOString();
    requirePrepared(db)(
      `UPDATE budget_lines SET ${assignment} = ?, updated_at = ?
        WHERE id = ? AND household_id = ? AND deleted_at IS NULL;`,
    ).run(value, now, lineId, householdId);
    appendOutboxEntry(db, householdId, 'budget_lines', lineId, 'upsert');
  });
}

export function setHardCap(
  db: DatabaseLike,
  householdId: string,
  lineId: string,
  hardCap: boolean,
): void {
  updateLine(db, householdId, lineId, 'hard_cap', hardCap ? 1 : 0);
}

export function setLineArchived(
  db: DatabaseLike,
  householdId: string,
  lineId: string,
  archived: boolean,
): void {
  updateLine(db, householdId, lineId, 'archived', archived ? 1 : 0);
}

export function renameLine(
  db: DatabaseLike,
  householdId: string,
  lineId: string,
  name: string,
): void {
  const trimmed = name.trim();
  if (!trimmed) throw new Error('Enter a name for the budget line.');
  updateLine(db, householdId, lineId, 'name', trimmed);
}

// FR-7: a Miscellaneous line always exists, with its own cap.
export function ensureMiscLine(db: DatabaseLike, householdId: string): void {
  const existing = requirePrepared(db)(
    `SELECT 1 AS found FROM budget_lines
      WHERE household_id = ? AND kind = 'misc' AND deleted_at IS NULL LIMIT 1;`,
  ).get(householdId);
  if (!existing) addBudgetLine(db, householdId, { name: 'Miscellaneous', kind: 'misc' });
}
