import { debtBalance, lineStatus, sumTransactionTotals } from '../domain/budget';
import { dayOfMonth, daysInMonth, effectiveNow } from '../domain/dates';

import type { DatabaseLike } from './db';
import type { BudgetLine, DashboardSummary } from './types';
import { getSavingsPlanner } from './savings';

type DashboardDatabase = DatabaseLike & {
  prepare: (sql: string) => {
    all: (...values: unknown[]) => Record<string, unknown>[];
    get: (...values: unknown[]) => Record<string, unknown> | undefined;
  };
};

export type HomeDashboardSnapshot = {
  summary: DashboardSummary & {
    daysLeft: number;
    daysElapsed: number;
    monthLength: number;
    savingsStatus: 'On track' | 'Behind';
  };
  lines: BudgetLine[];
  totalPlanned: number;
};

type LineRow = {
  id: string;
  name: string;
  kind: string;
  hard_cap: number;
  planned: number;
};

type TransactionRow = {
  amount: number;
  direction: 'expense' | 'income' | 'transfer' | 'savings';
  line_id: string | null;
  debt_id: string | null;
};

function requireDatabase(db: DatabaseLike): DashboardDatabase {
  if (!db.prepare) {
    throw new Error('Database does not support prepared queries.');
  }
  return db as DashboardDatabase;
}

export function getHomeDashboardSnapshot(
  db: DatabaseLike,
  householdId: string,
  monthKey: string,
  now = effectiveNow(),
): HomeDashboardSnapshot {
  const database = requireDatabase(db);
  const monthStart = `${monthKey}-01`;
  const monthDate = new Date(`${monthStart}T12:00:00`);
  const elapsed =
    monthKey === `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
      ? dayOfMonth(now, 'Africa/Douala')
      : monthDate > now
        ? 0
        : daysInMonth(monthDate, 'Africa/Douala');
  const monthLength = daysInMonth(monthDate, 'Africa/Douala');
  const daysLeft = Math.max(0, monthLength - elapsed);

  const linesRows = database
    .prepare(
      `SELECT bl.id, bl.name, bl.kind, bl.hard_cap,
        COALESCE(a.planned_amount, 0) AS planned
       FROM budget_lines bl
       LEFT JOIN allocations a
         ON a.line_id = bl.id AND a.household_id = bl.household_id
        AND a.month = ? AND a.deleted_at IS NULL
       WHERE bl.household_id = ? AND bl.deleted_at IS NULL AND bl.archived = 0
       ORDER BY bl.sort_order, bl.name;`,
    )
    .all(monthKey, householdId) as unknown as LineRow[];

  const transactionRows = database
    .prepare(
      `SELECT t.amount, CASE WHEN t.direction = 'expense' AND bl.kind = 'savings'
        THEN 'savings' ELSE t.direction END AS direction, t.line_id, t.debt_id
       FROM transactions t LEFT JOIN budget_lines bl ON bl.id = t.line_id AND bl.household_id = t.household_id
       WHERE t.household_id = ? AND substr(t.occurred_at, 1, 7) = ?
         AND t.deleted_at IS NULL AND t.status = 'confirmed';`,
    )
    .all(householdId, monthKey) as unknown as TransactionRow[];

  const totals = sumTransactionTotals(
    transactionRows.filter(
      (row): row is TransactionRow & { direction: 'expense' | 'income' | 'transfer' } =>
        row.direction !== 'savings',
    ),
  );
  const monthlySavings = transactionRows
    .filter((row) => row.direction === 'savings')
    .reduce((sum, row) => sum + Number(row.amount), 0);
  const spentByLine = new Map<string, number>();
  const paidByDebt = new Map<string, number>();
  for (const transaction of transactionRows) {
    if (transaction.direction !== 'expense' && transaction.direction !== 'savings') continue;
    if (transaction.line_id) {
      spentByLine.set(
        transaction.line_id,
        (spentByLine.get(transaction.line_id) ?? 0) + transaction.amount,
      );
    }
    if (transaction.debt_id && transaction.direction === 'expense') {
      paidByDebt.set(
        transaction.debt_id,
        (paidByDebt.get(transaction.debt_id) ?? 0) + transaction.amount,
      );
    }
  }

  const lines: BudgetLine[] = linesRows.map((line) => {
    const planned = Number(line.planned);
    const spent = spentByLine.get(line.id) ?? 0;
    const state = lineStatus(planned, spent, elapsed, monthLength).state;
    // Pace needs at least 3 days of data (PRD spend-check rule).
    const projected = elapsed >= 3 ? Math.round((spent / elapsed) * monthLength) : null;
    return {
      id: line.id,
      name: line.name,
      kind: line.kind,
      planned,
      spent,
      remaining: planned - spent,
      percentUsed: planned > 0 ? Math.round((spent / planned) * 100) : spent > 0 ? 100 : 0,
      projected,
      hardCap: Boolean(line.hard_cap),
      status: state === 'over' ? 'blocked' : state === 'warning' ? 'warn' : 'ok',
    };
  });

  const totalPlanned = lines.reduce((sum, line) => sum + line.planned, 0);
  const debtRows = database
    .prepare(
      `SELECT id, original_amount FROM debts
       WHERE household_id = ? AND deleted_at IS NULL;`,
    )
    .all(householdId) as { id: string; original_amount: number }[];
  const debtRemaining = debtRows.reduce(
    (sum, debt) => sum + debtBalance(Number(debt.original_amount), paidByDebt.get(debt.id) ?? 0),
    0,
  );

  const savings = getSavingsPlanner(database, householdId, Number(monthKey.slice(0, 4)), monthKey);
  const savingsTarget = savings.totalTarget;
  const savingsSaved = savings.totalSaved;
  const plannedToDate = savings.goals
    .flatMap((goal) => goal.months)
    .filter((item) => item.month <= monthKey)
    .reduce((sum, item) => sum + item.planned, 0);
  const savingsStatus = savingsSaved >= plannedToDate ? 'On track' : 'Behind';

  const label = monthDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  const summary: HomeDashboardSnapshot['summary'] = {
    label,
    income: totals.income,
    spent: totals.expenses,
    remaining: totals.income - totals.expenses - monthlySavings,
    savingsTarget,
    savingsSaved,
    debtRemaining,
    daysLeft,
    daysElapsed: elapsed,
    monthLength,
    savingsStatus,
  };

  return { summary, lines, totalPlanned };
}
