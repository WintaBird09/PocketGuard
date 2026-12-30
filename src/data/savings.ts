import type { DatabaseLike } from './db';
import {
  assertMonthKey,
  assertWholeAmount,
  inTransaction,
  newId,
  requirePrepared,
} from './household';
import { addBudgetLine, nextMonth, setAllocation } from './plan';
import { appendOutboxEntry } from './repos';
import { effectiveNow, localDateString, monthKeyForDate } from '../domain/dates';

export type SavingsCommitment = {
  id: string;
  month: string;
  plannedAmount: number;
  savedAmount: number | null;
  savedAt: string | null;
};

export type SavingsOverview = {
  goalName: string;
  target: number;
  saved: number;
  monthlyCommitment: number;
  projectedGap: number;
  /** Confirmed savings plus every still-unconfirmed commitment, if the plan is followed. */
  projectedTotal: number;
  shortfall: number;
  overdueMonths: string[];
  commitments: SavingsCommitment[];
};

type PreparedDatabase = DatabaseLike & {
  prepare: NonNullable<DatabaseLike['prepare']>;
};

function requirePreparedDatabase(db: DatabaseLike): PreparedDatabase {
  if (!db.prepare) throw new Error('Database does not support prepared queries.');
  return db as PreparedDatabase;
}

export function getSavingsOverview(
  db: DatabaseLike,
  householdId: string,
  monthKey: string,
): SavingsOverview | null {
  const goal = getSavingsPlanner(db, householdId, Number(monthKey.slice(0, 4)), monthKey).goals[0];
  if (!goal) return null;
  const saved = goal.saved;
  const projectedTotal =
    saved + goal.months.reduce((sum, item) => sum + Math.max(0, item.planned - item.saved), 0);
  const commitments = goal.commitments.filter((commitment) => commitment.month === monthKey);
  const monthlyCommitment = commitments.reduce((total, commitment) => {
    return total + commitment.plannedAmount;
  }, 0);

  return {
    goalName: goal.name,
    target: goal.target,
    saved,
    monthlyCommitment,
    projectedGap: Math.max(0, goal.target - saved),
    projectedTotal,
    shortfall: Math.max(0, goal.target - projectedTotal),
    overdueMonths: goal.overdueMonths,
    commitments,
  };
}

export function confirmSavingsCommitment(
  db: DatabaseLike,
  householdId: string,
  commitmentId: string,
  savedAmount?: number,
  savedAt = effectiveNow().toISOString(),
): boolean {
  const database = requirePreparedDatabase(db);
  const transaction = database.transaction
    ? database.transaction.bind(database)
    : (fn: () => unknown) => fn;

  return transaction(() => {
    const commitment = database
      .prepare(
        `SELECT planned_amount, saved_at FROM savings_commitments
         WHERE id = ? AND household_id = ? AND deleted_at IS NULL LIMIT 1;`,
      )
      .get(commitmentId, householdId) as
      { planned_amount: number; saved_at: string | null } | undefined;
    if (!commitment) throw new Error('Savings commitment was not found.');
    if (commitment.saved_at !== null) return false;
    const amount = savedAmount ?? Number(commitment.planned_amount);
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      throw new Error('Saved amount must be a positive whole number.');
    }

    database
      .prepare(
        `UPDATE savings_commitments SET saved_amount = ?, saved_at = ?, updated_at = ?
         WHERE id = ? AND household_id = ? AND saved_at IS NULL AND deleted_at IS NULL;`,
      )
      .run(amount, savedAt, savedAt, commitmentId, householdId);
    appendOutboxEntry(database, householdId, 'savings_commitments', commitmentId, 'upsert');
    return true;
  })() as boolean;
}

export type GoalPlan = {
  id: string;
  name: string;
  target: number;
  dueDate: string;
  periodType: 'month' | 'year' | null;
  startMonth: string | null;
  periodSaved: number;
  saved: number;
  /** Everything planned across all months, confirmed or not. */
  planned: number;
  monthlyAmount: number;
  thisMonthPlanned: number;
  overdueMonths: string[];
  commitments: SavingsCommitment[];
  months: GoalMonth[];
  lineIds: string[];
  hasAmbiguousLines: boolean;
  canLinkLine: boolean;
};

export type GoalMonth = {
  month: string;
  planned: number;
  saved: number;
  manualAmount: number;
  transactionAmount: number;
  needsReview: boolean;
  reviewChoice: 'manual' | 'transactions' | 'both' | null;
  reviewCommitmentId: string | null;
  reviewSnapshot: string | null;
};

export type YearMonth = { month: string; planned: number; saved: number };

export type SavingsPlanner = {
  year: number;
  goals: GoalPlan[];
  months: YearMonth[];
  yearPlanned: number;
  yearSaved: number;
  totalTarget: number;
  totalSaved: number;
  unlinkedLines: { id: string; name: string }[];
};

const maxCommitmentMonths = 120;

export function getSavingsPlanner(
  db: DatabaseLike,
  householdId: string,
  year: number,
  currentMonth: string,
): SavingsPlanner {
  const database = requirePreparedDatabase(db);
  const goalRows = database
    .prepare(
      `SELECT id, name, target_amount, due_date, line_id, period_type, start_month FROM savings_goals
       WHERE household_id = ? AND deleted_at IS NULL ORDER BY created_at, id;`,
    )
    .all(householdId) as {
    id: string;
    name: string;
    target_amount: number;
    due_date: string;
    line_id: string | null;
    period_type: 'month' | 'year' | null;
    start_month: string | null;
  }[];
  const commitmentRows = database
    .prepare(
      `SELECT id, goal_id, line_id, month, planned_amount, saved_amount, saved_at, review_resolution
       FROM savings_commitments
       WHERE household_id = ? AND deleted_at IS NULL ORDER BY month, id;`,
    )
    .all(householdId) as {
    id: string;
    goal_id: string;
    line_id: string;
    month: string;
    planned_amount: number;
    saved_amount: number | null;
    saved_at: string | null;
    review_resolution: string | null;
  }[];

  const lines = database
    .prepare(
      `SELECT id, name FROM budget_lines
       WHERE household_id = ? AND kind = 'savings' AND deleted_at IS NULL ORDER BY name, id;`,
    )
    .all(householdId) as { id: string; name: string }[];
  const transactions = database
    .prepare(
      `SELECT line_id, savings_goal_id, occurred_at, amount FROM transactions
       WHERE household_id = ? AND direction IN ('expense', 'savings') AND status = 'confirmed'
         AND deleted_at IS NULL AND (line_id IS NOT NULL OR savings_goal_id IS NOT NULL)
       ORDER BY occurred_at, amount, id;`,
    )
    .all(householdId) as {
    line_id: string | null;
    savings_goal_id: string | null;
    occurred_at: string;
    amount: number;
  }[];
  const goalLines = new Map(
    goalRows.map((goal) => [
      goal.id,
      new Set([
        ...(goal.line_id ? [goal.line_id] : []),
        ...commitmentRows.filter((row) => row.goal_id === goal.id).map((row) => row.line_id),
      ]),
    ]),
  );
  const lineOwners = new Map<string, string[]>();
  for (const [goalId, ids] of goalLines) {
    for (const id of ids) lineOwners.set(id, [...(lineOwners.get(id) ?? []), goalId]);
  }

  const goals: GoalPlan[] = goalRows.map((goal) => {
    const rows = commitmentRows.filter((row) => row.goal_id === goal.id);
    const commitments = rows.map((row) => ({
      id: row.id,
      month: row.month,
      plannedAmount: Number(row.planned_amount),
      savedAmount: row.saved_amount === null ? null : Number(row.saved_amount),
      savedAt: row.saved_at,
    }));
    const allLineIds = [...(goalLines.get(goal.id) ?? [])];
    const lineIds = (goal.line_id ? [goal.line_id] : allLineIds).filter(
      (id) => lineOwners.get(id)?.length === 1,
    );
    const payments = transactions
      .filter((transaction) =>
        transaction.savings_goal_id
          ? transaction.savings_goal_id === goal.id
          : transaction.line_id !== null && lineIds.includes(transaction.line_id),
      )
      .map((transaction) => ({
        ...transaction,
        month: monthKeyForDate(new Date(transaction.occurred_at), 'Africa/Douala'),
      }));
    const months = [...new Set([...rows.map((row) => row.month), ...payments.map((p) => p.month)])]
      .sort()
      .map((month): GoalMonth => {
        const monthRows = rows.filter((row) => row.month === month);
        const manualRows = monthRows.filter((row) => row.saved_at !== null);
        const monthPayments = payments.filter((payment) => payment.month === month);
        const manualAmount = manualRows.reduce(
          (sum, row) => sum + Number(row.saved_amount ?? 0),
          0,
        );
        const transactionAmount = monthPayments.reduce((sum, row) => sum + Number(row.amount), 0);
        const snapshot =
          manualRows.length &&
          (monthPayments.length || manualRows.some((row) => row.review_resolution))
            ? JSON.stringify({
                manual: manualRows
                  .map((row) => [row.saved_amount, new Date(row.saved_at!).toISOString()])
                  .sort(),
                transactions: monthPayments
                  .map((row) => [row.amount, new Date(row.occurred_at).toISOString()])
                  .sort(),
              })
            : null;
        const choices = new Set<'manual' | 'transactions' | 'both'>();
        for (const row of manualRows) {
          if (!snapshot || !row.review_resolution) continue;
          try {
            const review = JSON.parse(row.review_resolution) as {
              snapshot?: unknown;
              choice?: unknown;
            };
            if (
              review.snapshot === snapshot &&
              (review.choice === 'manual' ||
                review.choice === 'transactions' ||
                review.choice === 'both')
            ) {
              choices.add(review.choice);
            }
          } catch {
            // Invalid or outdated reviews must be confirmed again.
          }
        }
        const choice = choices.size === 1 ? [...choices][0] : null;
        return {
          month,
          planned: monthRows.reduce((sum, row) => sum + Number(row.planned_amount), 0),
          saved:
            (snapshot && !choice) || choice === 'manual'
              ? manualAmount
              : choice === 'both'
                ? manualAmount + transactionAmount
                : choice !== 'transactions' && manualRows.length && !monthPayments.length
                  ? manualAmount
                  : transactionAmount,
          manualAmount,
          transactionAmount,
          needsReview: Boolean(snapshot && !choice),
          reviewChoice: choice,
          reviewCommitmentId: snapshot ? (manualRows[0]?.id ?? null) : null,
          reviewSnapshot: snapshot,
        };
      });
    return {
      id: goal.id,
      name: goal.name,
      target: Number(goal.target_amount),
      dueDate: goal.due_date,
      periodType: goal.period_type,
      startMonth: goal.start_month,
      periodSaved:
        goal.period_type && goal.start_month
          ? months
              .filter(
                (item) =>
                  item.month >= goal.start_month! && item.month <= goal.due_date.slice(0, 7),
              )
              .reduce((sum, item) => sum + item.saved, 0)
          : months.reduce((sum, item) => sum + item.saved, 0),
      saved: months.reduce((sum, item) => sum + item.saved, 0),
      planned: commitments.reduce((n, c) => n + c.plannedAmount, 0),
      monthlyAmount: commitments[0]?.plannedAmount ?? 0,
      thisMonthPlanned: commitments
        .filter((c) => c.month === currentMonth)
        .reduce((n, c) => n + c.plannedAmount, 0),
      overdueMonths: months
        .filter(
          (item) =>
            item.month < currentMonth &&
            item.saved < item.planned &&
            (!goal.period_type ||
              !goal.start_month ||
              (item.month >= goal.start_month && item.month <= goal.due_date.slice(0, 7))),
        )
        .map((item) => item.month),
      commitments,
      months,
      lineIds,
      hasAmbiguousLines: allLineIds.some((id) => (lineOwners.get(id)?.length ?? 0) > 1),
      canLinkLine:
        !goal.line_id &&
        (allLineIds.length === 0 || allLineIds.some((id) => (lineOwners.get(id)?.length ?? 0) > 1)),
    };
  });

  const months: YearMonth[] = Array.from({ length: 12 }, (_, index) => {
    const month = `${year}-${String(index + 1).padStart(2, '0')}`;
    const inMonth = goals.flatMap((goal) => goal.months).filter((item) => item.month === month);
    return {
      month,
      planned: inMonth.reduce((n, item) => n + item.planned, 0),
      saved: inMonth.reduce((n, item) => n + item.saved, 0),
    };
  });

  return {
    year,
    goals,
    months,
    yearPlanned: months.reduce((n, m) => n + m.planned, 0),
    yearSaved: months.reduce((n, m) => n + m.saved, 0),
    totalTarget: goals.reduce((n, g) => n + g.target, 0),
    totalSaved: goals.reduce((n, g) => n + g.saved, 0),
    unlinkedLines: lines.filter((line) => !lineOwners.has(line.id)),
  };
}

export function reviewSavingsMonth(
  db: DatabaseLike,
  householdId: string,
  goalId: string,
  month: string,
  snapshot: string,
  choice: 'manual' | 'transactions' | 'both',
): void {
  inTransaction(db, () => {
    const item = getSavingsPlanner(db, householdId, Number(month.slice(0, 4)), month)
      .goals.find((goal) => goal.id === goalId)
      ?.months.find((entry) => entry.month === month);
    if (!item || item.reviewSnapshot !== snapshot || !item.reviewCommitmentId) {
      throw new Error('Savings changed. Review the current amounts again.');
    }
    const now = new Date().toISOString();
    const prepare = requirePrepared(db);
    const rows = prepare(
      `SELECT id FROM savings_commitments WHERE goal_id = ? AND household_id = ?
       AND month = ? AND saved_at IS NOT NULL AND deleted_at IS NULL;`,
    ).all(goalId, householdId, month);
    const update = prepare(
      `UPDATE savings_commitments SET review_resolution = ?, updated_at = ?
       WHERE id = ? AND household_id = ? AND deleted_at IS NULL;`,
    );
    for (const row of rows) {
      if (typeof row.id !== 'string') throw new Error('Invalid savings confirmation.');
      update.run(JSON.stringify({ snapshot, choice }), now, row.id, householdId);
      appendOutboxEntry(db, householdId, 'savings_commitments', row.id, 'upsert');
    }
  });
}

export function linkSavingsGoalToLine(
  db: DatabaseLike,
  householdId: string,
  goalId: string,
  lineId: string,
): void {
  inTransaction(db, () => {
    const prepare = requirePrepared(db);
    const goal = prepare(
      'SELECT id, line_id FROM savings_goals WHERE id = ? AND household_id = ? AND deleted_at IS NULL;',
    ).get(goalId, householdId);
    const line = prepare(
      `SELECT id FROM budget_lines WHERE id = ? AND household_id = ?
       AND kind = 'savings' AND deleted_at IS NULL;`,
    ).get(lineId, householdId);
    if (!goal || !line) throw new Error('Choose an active savings goal and category.');
    const currentGoal = getSavingsPlanner(db, householdId, 2000, '2000-01').goals.find(
      (entry) => entry.id === goalId,
    );
    if (!currentGoal?.canLinkLine) {
      throw new Error('This goal already has an unambiguous savings category.');
    }
    if (
      prepare(
        'SELECT id FROM savings_goals WHERE line_id = ? AND household_id = ? AND deleted_at IS NULL LIMIT 1;',
      ).get(lineId, householdId) ||
      prepare(
        'SELECT id FROM savings_commitments WHERE line_id = ? AND household_id = ? AND deleted_at IS NULL LIMIT 1;',
      ).get(lineId, householdId)
    )
      throw new Error('This category is already linked to a savings goal.');
    prepare(
      'UPDATE savings_goals SET line_id = ?, updated_at = ? WHERE id = ? AND household_id = ?;',
    ).run(lineId, new Date().toISOString(), goalId, householdId);
    appendOutboxEntry(db, householdId, 'savings_goals', goalId, 'upsert');
  });
}

export function setSavingsMonthTarget(
  db: DatabaseLike,
  householdId: string,
  goalId: string,
  month: string,
  amount: number,
): void {
  assertMonthKey(month);
  assertWholeAmount(amount, true);
  inTransaction(db, () => {
    const goal = getSavingsPlanner(db, householdId, Number(month.slice(0, 4)), month).goals.find(
      (entry) => entry.id === goalId,
    );
    if (!goal) throw new Error('Savings goal was not found.');
    if (goal.lineIds.length !== 1) {
      throw new Error('Link this goal to one savings category before setting a monthly target.');
    }
    setAllocation(db, householdId, goal.lineIds[0], month, amount);
  });
}

export function savingsPeriodEndMonth(startMonth: string, period: 'month' | 'year'): string {
  assertMonthKey(startMonth);
  let end = startMonth;
  for (let index = 1; index < (period === 'year' ? 12 : 1); index += 1) end = nextMonth(end);
  return end;
}

export function addSavingsGoalForPeriod(
  db: DatabaseLike,
  householdId: string,
  draft: { name: string; monthlyAmount: number; periodType: 'month' | 'year' },
  startMonth: string,
  incomeStreamId: string | null = null,
): string {
  assertWholeAmount(draft.monthlyAmount);
  const endMonth = savingsPeriodEndMonth(startMonth, draft.periodType);
  const [year, month] = endMonth.split('-').map(Number);
  const day = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const target = draft.monthlyAmount * (draft.periodType === 'year' ? 12 : 1);
  assertWholeAmount(target);
  return addSavingsGoal(
    db,
    householdId,
    {
      name: draft.name,
      target,
      monthlyAmount: draft.monthlyAmount,
      dueDate: `${endMonth}-${String(day).padStart(2, '0')}`,
      periodType: draft.periodType,
    },
    startMonth,
    incomeStreamId,
  );
}

// Creates a goal and plans monthly commitments through the due month. A zero monthly amount
// creates the goal without recording savings or planned contributions.
export function addSavingsGoal(
  db: DatabaseLike,
  householdId: string,
  draft: {
    name: string;
    target: number;
    monthlyAmount: number;
    dueDate: string;
    periodType?: 'month' | 'year';
  },
  startMonth: string,
  // Funds only the start month; later months are linked from the Budget screen.
  incomeStreamId: string | null = null,
): string {
  const name = draft.name.trim();
  if (!name) throw new Error('Enter a name for the savings goal.');
  assertMonthKey(startMonth);
  assertWholeAmount(draft.target);
  assertWholeAmount(draft.monthlyAmount, true);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.dueDate)) throw new Error('Choose a target date.');
  const dueMonth = draft.dueDate.slice(0, 7);
  if (dueMonth < startMonth) throw new Error('The target date must be this month or later.');

  const months: string[] = [];
  for (let month = startMonth; month <= dueMonth; month = nextMonth(month)) months.push(month);
  if (months.length > maxCommitmentMonths) throw new Error('Choose a target within 10 years.');

  return inTransaction(db, () => {
    const prepare = requirePrepared(db);
    if (
      prepare(
        'SELECT id FROM savings_goals WHERE household_id = ? AND deleted_at IS NULL AND lower(trim(name)) = lower(?) LIMIT 1;',
      ).get(householdId, name)
    ) {
      throw new Error('A savings goal with this name already exists. Use the existing goal.');
    }
    const lineId = addBudgetLine(db, householdId, { name, kind: 'savings' });
    const goalId = newId();
    const now = new Date().toISOString();
    prepare(
      `INSERT INTO savings_goals (id, household_id, name, target_amount, due_date, line_id, period_type, start_month, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
    ).run(
      goalId,
      householdId,
      name,
      draft.target,
      draft.dueDate,
      lineId,
      draft.periodType ?? null,
      draft.periodType ? startMonth : null,
      now,
      now,
    );
    appendOutboxEntry(db, householdId, 'savings_goals', goalId, 'create');

    let remaining = draft.target;
    for (const month of months) {
      const amount = Math.min(draft.monthlyAmount, remaining);
      if (amount <= 0) break;
      remaining -= amount;
      const id = newId();
      prepare(
        `INSERT INTO savings_commitments
           (id, household_id, goal_id, line_id, month, planned_amount, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?);`,
      ).run(id, householdId, goalId, lineId, month, amount, now, now);
      appendOutboxEntry(db, householdId, 'savings_commitments', id, 'create');
      setAllocation(
        db,
        householdId,
        lineId,
        month,
        amount,
        month === startMonth ? incomeStreamId : undefined,
      );
    }
    return goalId;
  });
}

export function deleteSavingsGoal(db: DatabaseLike, householdId: string, goalId: string): void {
  inTransaction(db, () => {
    const prepare = requirePrepared(db);
    const goal = prepare(
      'SELECT id FROM savings_goals WHERE id = ? AND household_id = ? AND deleted_at IS NULL;',
    ).get(goalId, householdId);
    if (!goal) throw new Error('Savings goal was not found.');
    const transactions = prepare(
      `SELECT occurred_at FROM transactions
       WHERE household_id = ? AND status = 'confirmed'
         AND (savings_goal_id = ? OR (savings_goal_id IS NULL AND direction = 'expense' AND line_id IN (
           SELECT line_id FROM savings_goals WHERE id = ? AND household_id = ?
           UNION SELECT line_id FROM savings_commitments WHERE goal_id = ? AND household_id = ?
         )));`,
    ).all(householdId, goalId, goalId, householdId, goalId, householdId);
    const latestDay = transactions.reduce<string | null>((latest, row) => {
      if (typeof row.occurred_at !== 'string')
        throw new Error('A savings transaction has an invalid date.');
      const date = new Date(row.occurred_at);
      if (!Number.isFinite(date.getTime()))
        throw new Error('A savings transaction has an invalid date.');
      const day = localDateString(date);
      return !latest || day > latest ? day : latest;
    }, null);
    if (latestDay) {
      const unlock = new Date(`${latestDay}T00:00:00Z`);
      unlock.setUTCDate(unlock.getUTCDate() + 30);
      const unlockDay = unlock.toISOString().slice(0, 10);
      if (localDateString(effectiveNow()) < unlockDay) {
        throw new Error(
          `This goal can be deleted from ${unlockDay}, 30 days after its latest transaction. Deleted transactions also count.`,
        );
      }
    }
    const now = new Date().toISOString();
    const result = prepare(
      `UPDATE savings_goals SET deleted_at = ?, updated_at = ?
        WHERE id = ? AND household_id = ? AND deleted_at IS NULL;`,
    ).run(now, now, goalId, householdId) as { changes?: number };
    if (result.changes === 0) throw new Error('Savings goal was not found.');
    appendOutboxEntry(db, householdId, 'savings_goals', goalId, 'delete');
    const rows = prepare(
      `SELECT id FROM savings_commitments
        WHERE household_id = ? AND goal_id = ? AND deleted_at IS NULL;`,
    ).all(householdId, goalId) as { id: string }[];
    prepare(
      `UPDATE savings_commitments SET deleted_at = ?, updated_at = ?
        WHERE household_id = ? AND goal_id = ? AND deleted_at IS NULL;`,
    ).run(now, now, householdId, goalId);
    for (const row of rows) {
      appendOutboxEntry(db, householdId, 'savings_commitments', row.id, 'delete');
    }
  });
}
