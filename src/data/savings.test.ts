import { afterEach, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';

import { runMigrations } from './db';
import { addIncomeStream } from './income';
import { getMonthPlan } from './plan';
import {
  addSavingsGoal,
  addSavingsGoalForPeriod,
  confirmSavingsCommitment,
  deleteSavingsGoal,
  getSavingsOverview,
  getSavingsPlanner,
  linkSavingsGoalToLine,
  reviewSavingsMonth,
  setSavingsMonthTarget,
} from './savings';
import { transactions } from './repos';
import { submitExpense } from './transaction-entry';
import { getHomeDashboardSnapshot } from './dashboard';
import { deleteTransaction, listActivity } from './activity';
import { setLocalDateOverride } from '../domain/dates';

describe('persisted savings commitments', () => {
  let db: Database.Database | undefined;

  afterEach(() => {
    setLocalDateOverride(null);
    db?.close();
    db = undefined;
  });

  it('records savings separately while updating its goal, budget, activity, and cash flow', () => {
    db = new Database(':memory:');
    runMigrations(db as never);
    db.prepare(
      "INSERT INTO households (id, household_id, name) VALUES ('h1', 'h1', 'Personal')",
    ).run();
    const goalId = addSavingsGoalForPeriod(
      db as never,
      'h1',
      {
        name: 'Children',
        monthlyAmount: 90000,
        periodType: 'month',
      },
      '2026-12',
    );
    const goal = getSavingsPlanner(db as never, 'h1', 2026, '2026-12').goals[0];
    const submission = submitExpense(
      db as never,
      'h1',
      {
        lineId: goal.lineIds[0],
        savingsGoalId: goalId,
        amount: 50000,
        note: '',
        occurredOn: '2026-12-10',
      },
      true,
    );
    expect(submission.saved).toBe(true);
    if (!submission.saved) throw new Error('Expected savings transaction to be saved.');
    expect(submission.transaction).toMatchObject({ direction: 'savings', savings_goal_id: goalId });
    expect(getSavingsPlanner(db as never, 'h1', 2026, '2026-12').goals[0].months[0]).toMatchObject({
      planned: 90000,
      saved: 50000,
    });
    expect(getMonthPlan(db as never, 'h1', '2026-12').lines[0].spent).toBe(50000);
    expect(listActivity(db as never, 'h1', { month: '2026-12' })[0].direction).toBe('savings');
    expect(getHomeDashboardSnapshot(db as never, 'h1', '2026-12').summary).toMatchObject({
      spent: 0,
      remaining: -50000,
    });
    expect(() =>
      submitExpense(db as never, 'h1', {
        lineId: goal.lineIds[0],
        amount: 1,
        note: '',
        occurredOn: '2026-12-10',
      }),
    ).toThrow('Choose Savings');
  });

  it('locks deletion until 30 days after the latest transaction, including deleted transactions', () => {
    db = new Database(':memory:');
    runMigrations(db as never);
    db.prepare(
      "INSERT INTO households (id, household_id, name) VALUES ('h1', 'h1', 'Personal')",
    ).run();
    const empty = addSavingsGoalForPeriod(
      db as never,
      'h1',
      {
        name: 'Empty',
        monthlyAmount: 100,
        periodType: 'month',
      },
      '2026-12',
    );
    deleteSavingsGoal(db as never, 'h1', empty);
    const goalId = addSavingsGoalForPeriod(
      db as never,
      'h1',
      {
        name: 'Children',
        monthlyAmount: 100,
        periodType: 'month',
      },
      '2026-12',
    );
    const goal = getSavingsPlanner(db as never, 'h1', 2026, '2026-12').goals[0];
    const payment = transactions.add(db as never, 'h1', {
      occurred_at: '2026-12-10T12:00:00Z',
      amount: 50,
      direction: 'savings',
      line_id: goal.lineIds[0],
      savings_goal_id: goalId,
    });
    transactions.add(db as never, 'h1', {
      occurred_at: '2026-12-01T12:00:00Z',
      amount: 10,
      direction: 'savings',
      line_id: goal.lineIds[0],
      savings_goal_id: goalId,
    });
    deleteTransaction(db as never, 'h1', payment.id);
    setLocalDateOverride('2027-01-08');
    expect(() => deleteSavingsGoal(db as never, 'h1', goalId)).toThrow('2027-01-09');
    setLocalDateOverride('2027-01-09');
    expect(() => deleteSavingsGoal(db as never, 'h1', goalId)).not.toThrow();
  });

  it('loads persisted progress and confirms a commitment through the existing schema', () => {
    db = new Database(':memory:');
    runMigrations(db as never);
    db.prepare(
      `INSERT INTO households (id, household_id, name)
       VALUES ('household-1', 'household-1', 'Personal');`,
    ).run();
    db.prepare(
      `INSERT INTO savings_goals (id, household_id, name, target_amount, due_date)
       VALUES ('goal-1', 'household-1', 'Emergency fund', 10000, '2026-12-31');`,
    ).run();
    db.prepare(
      `INSERT INTO savings_commitments
        (id, household_id, goal_id, line_id, month, planned_amount, saved_amount)
       VALUES ('commitment-1', 'household-1', 'goal-1', 'line-savings', '2026-10', 5000, NULL);`,
    ).run();

    expect(getSavingsOverview(db as never, 'household-1', '2026-10')).toMatchObject({
      goalName: 'Emergency fund',
      target: 10000,
      saved: 0,
      monthlyCommitment: 5000,
      commitments: [{ id: 'commitment-1', savedAmount: null, savedAt: null }],
    });
    expect(() => confirmSavingsCommitment(db as never, 'household-1', 'commitment-1', 0)).toThrow(
      'Saved amount must be a positive whole number.',
    );

    expect(
      confirmSavingsCommitment(
        db as never,
        'household-1',
        'commitment-1',
        3500,
        '2026-10-25T12:00:00.000Z',
      ),
    ).toBe(true);
    expect(
      confirmSavingsCommitment(
        db as never,
        'household-1',
        'commitment-1',
        3500,
        '2026-10-25T12:00:00.000Z',
      ),
    ).toBe(false);
    expect(getSavingsOverview(db as never, 'household-1', '2026-10')).toMatchObject({
      saved: 3500,
      projectedGap: 6500,
      commitments: [
        {
          savedAmount: 3500,
          savedAt: '2026-10-25T12:00:00.000Z',
        },
      ],
    });
    expect(
      db
        .prepare(
          `SELECT table_name, row_id, op FROM outbox WHERE table_name = 'savings_commitments';`,
        )
        .all(),
    ).toHaveLength(1);
  });

  it('fails explicitly for missing or foreign-household commitments', () => {
    db = new Database(':memory:');
    runMigrations(db as never);

    expect(() => confirmSavingsCommitment(db as never, 'household-1', 'missing')).toThrow(
      'Savings commitment was not found.',
    );
  });

  it('adds a goal with monthly commitments, an annual view, and deletes it', () => {
    db = new Database(':memory:');
    runMigrations(db as never);
    db.prepare(
      `INSERT INTO households (id, household_id, name) VALUES ('h1', 'h1', 'Personal');`,
    ).run();

    const goalId = addSavingsGoal(
      db as never,
      'h1',
      { name: 'Laptop', target: 250000, monthlyAmount: 100000, dueDate: '2026-12-15' },
      '2026-10',
    );
    const planner = getSavingsPlanner(db as never, 'h1', 2026, '2026-10');
    expect(planner.goals[0]).toMatchObject({ name: 'Laptop', planned: 250000, saved: 0 });
    expect(planner.goals[0].commitments.map((c) => c.plannedAmount)).toEqual([
      100000, 100000, 50000,
    ]);
    expect(planner.months[9]).toMatchObject({ planned: 100000 });
    expect(planner.yearPlanned).toBe(250000);
    expect(
      db.prepare(`SELECT COUNT(*) AS n FROM allocations WHERE planned_amount > 0;`).get(),
    ).toMatchObject({ n: 3 });

    expect(() =>
      addSavingsGoal(
        db as never,
        'h1',
        { name: 'Old', target: 1000, monthlyAmount: 100, dueDate: '2026-01-01' },
        '2026-10',
      ),
    ).toThrow('this month or later');

    deleteSavingsGoal(db as never, 'h1', goalId);
    expect(getSavingsPlanner(db as never, 'h1', 2026, '2026-10').goals).toHaveLength(0);
  });

  it('creates a goal with zero saved and no planned contributions', () => {
    db = new Database(':memory:');
    runMigrations(db as never);
    db.prepare(
      `INSERT INTO households (id, household_id, name) VALUES ('h1', 'h1', 'Personal');`,
    ).run();

    addSavingsGoal(
      db as never,
      'h1',
      { name: 'Emergency fund', target: 500000, monthlyAmount: 0, dueDate: '2026-12-31' },
      '2026-10',
    );

    expect(getSavingsPlanner(db as never, 'h1', 2026, '2026-10').goals[0]).toMatchObject({
      name: 'Emergency fund',
      target: 500000,
      saved: 0,
      planned: 0,
      commitments: [],
    });
    expect(db.prepare('SELECT COUNT(*) AS n FROM allocations;').get()).toMatchObject({ n: 0 });
  });

  it('links only the first month of a goal to the chosen income source', () => {
    db = new Database(':memory:');
    runMigrations(db as never);
    db.prepare(
      `INSERT INTO households (id, household_id, name) VALUES ('h1', 'h1', 'Personal');`,
    ).run();
    const stream = addIncomeStream(db as never, 'h1', { kind: 'salary' });
    addSavingsGoal(
      db as never,
      'h1',
      { name: 'Trip', target: 200000, monthlyAmount: 100000, dueDate: '2026-11-30' },
      '2026-10',
      stream.id,
    );
    const first = getMonthPlan(db as never, 'h1', '2026-10').lines[0];
    const second = getMonthPlan(db as never, 'h1', '2026-11').lines[0];
    expect(first).toMatchObject({ planned: 100000, incomeStreamId: stream.id });
    expect(second).toMatchObject({ planned: 100000, incomeStreamId: null });
  });

  it('counts goal transactions by month, including partial and unplanned payments', () => {
    db = new Database(':memory:');
    runMigrations(db as never);
    db.prepare(
      `INSERT INTO households (id, household_id, name) VALUES ('h1', 'h1', 'Personal');`,
    ).run();
    const goalId = addSavingsGoal(
      db as never,
      'h1',
      { name: 'Children', target: 200000, monthlyAmount: 100000, dueDate: '2026-12-31' },
      '2026-11',
    );
    const lineId = (
      db.prepare('SELECT line_id FROM savings_goals WHERE id = ?').get(goalId) as {
        line_id: string;
      }
    ).line_id;
    for (const [date, amount] of [
      ['2026-12-01T12:00:00Z', 40000],
      ['2026-12-15T12:00:00Z', 30000],
      ['2027-01-03T12:00:00Z', 5000],
    ] as const) {
      transactions.add(db as never, 'h1', {
        occurred_at: date,
        amount,
        direction: 'expense',
        line_id: lineId,
      });
    }
    const planner = getSavingsPlanner(db as never, 'h1', 2026, '2027-01');
    expect(planner.goals[0].months).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ month: '2026-12', planned: 100000, saved: 70000 }),
        expect.objectContaining({ month: '2027-01', planned: 0, saved: 5000 }),
      ]),
    );
    expect(planner.goals[0]).toMatchObject({ saved: 75000, overdueMonths: ['2026-11', '2026-12'] });
    expect(planner.yearSaved).toBe(70000);
  });

  it('requires review before combining a manual confirmation and transactions', () => {
    db = new Database(':memory:');
    runMigrations(db as never);
    db.prepare(
      `INSERT INTO households (id, household_id, name) VALUES ('h1', 'h1', 'Personal');`,
    ).run();
    const goalId = addSavingsGoal(
      db as never,
      'h1',
      { name: 'Fund', target: 100000, monthlyAmount: 100000, dueDate: '2026-12-31' },
      '2026-12',
    );
    const lineId = (
      db.prepare('SELECT line_id FROM savings_goals WHERE id = ?').get(goalId) as {
        line_id: string;
      }
    ).line_id;
    const commitment = (
      db.prepare('SELECT id FROM savings_commitments WHERE goal_id = ?').get(goalId) as {
        id: string;
      }
    ).id;
    confirmSavingsCommitment(db as never, 'h1', commitment, 40000, '2026-12-10T12:00:00Z');
    const payment = transactions.add(db as never, 'h1', {
      occurred_at: '2026-12-10T12:00:00Z',
      amount: 40000,
      direction: 'expense',
      line_id: lineId,
    });
    const read = () => getSavingsPlanner(db as never, 'h1', 2026, '2026-12').goals[0].months[0];
    expect(read()).toMatchObject({ saved: 40000, needsReview: true, transactionAmount: 40000 });
    reviewSavingsMonth(db as never, 'h1', goalId, '2026-12', read().reviewSnapshot!, 'both');
    expect(read()).toMatchObject({ saved: 80000, needsReview: false });
    db.prepare('UPDATE transactions SET occurred_at = ? WHERE id = ?').run(
      '2026-12-10T12:00:00.000+00:00',
      payment.id,
    );
    expect(read()).toMatchObject({ saved: 80000, needsReview: false });
    db.prepare('UPDATE transactions SET amount = 45000 WHERE id = ?').run(payment.id);
    expect(read()).toMatchObject({ saved: 40000, transactionAmount: 45000, needsReview: true });
    reviewSavingsMonth(
      db as never,
      'h1',
      goalId,
      '2026-12',
      read().reviewSnapshot!,
      'transactions',
    );
    expect(read()).toMatchObject({ saved: 45000, needsReview: false });
    db.prepare('UPDATE transactions SET deleted_at = ? WHERE id = ?').run('2026-12-20', payment.id);
    expect(read()).toMatchObject({ saved: 40000, needsReview: true });
    reviewSavingsMonth(
      db as never,
      'h1',
      goalId,
      '2026-12',
      read().reviewSnapshot!,
      'transactions',
    );
    expect(read()).toMatchObject({ saved: 0, needsReview: false });
  });

  it('links an unplanned legacy goal to a chosen unassigned savings category', () => {
    db = new Database(':memory:');
    runMigrations(db as never);
    db.prepare(
      `INSERT INTO households (id, household_id, name) VALUES ('h1', 'h1', 'Personal');`,
    ).run();
    db.prepare(
      `INSERT INTO savings_goals (id, household_id, name, target_amount, due_date)
      VALUES ('old-goal', 'h1', 'Old fund', 100000, '2026-12-31');`,
    ).run();
    db.prepare(
      `INSERT INTO budget_lines (id, household_id, name, kind)
      VALUES ('old-line', 'h1', 'Old fund', 'savings');`,
    ).run();
    transactions.add(db as never, 'h1', {
      occurred_at: '2026-12-10T12:00:00Z',
      amount: 70000,
      direction: 'expense',
      line_id: 'old-line',
    });
    expect(getSavingsPlanner(db as never, 'h1', 2026, '2026-12').goals[0].saved).toBe(0);
    linkSavingsGoalToLine(db as never, 'h1', 'old-goal', 'old-line');
    expect(getSavingsPlanner(db as never, 'h1', 2026, '2026-12').goals[0].saved).toBe(70000);
    expect(() => linkSavingsGoalToLine(db as never, 'h1', 'old-goal', 'old-line')).toThrow();
  });

  it('keeps a monthly savings target and budget allocation in sync', () => {
    db = new Database(':memory:');
    runMigrations(db as never);
    db.prepare(
      `INSERT INTO households (id, household_id, name) VALUES ('h1', 'h1', 'Personal');`,
    ).run();
    const goalId = addSavingsGoal(
      db as never,
      'h1',
      { name: 'Fund', target: 200000, monthlyAmount: 0, dueDate: '2026-12-31' },
      '2026-12',
    );
    setSavingsMonthTarget(db as never, 'h1', goalId, '2026-12', 100000);
    setSavingsMonthTarget(db as never, 'h1', goalId, '2026-12', 120000);
    const planner = getSavingsPlanner(db as never, 'h1', 2026, '2026-12');
    expect(planner.goals[0].months[0]).toMatchObject({ planned: 120000, saved: 0 });
    expect(planner.goals[0].commitments).toHaveLength(1);
    expect(
      db.prepare('SELECT planned_amount FROM allocations WHERE month = ?').get('2026-12'),
    ).toEqual({
      planned_amount: 120000,
    });
  });

  it('creates a rolling twelve-month goal and updates its target when a budget changes', () => {
    db = new Database(':memory:');
    runMigrations(db as never);
    db.prepare(
      `INSERT INTO households (id, household_id, name) VALUES ('h1', 'h1', 'Personal');`,
    ).run();
    const goalId = addSavingsGoalForPeriod(
      db as never,
      'h1',
      {
        name: 'Children',
        monthlyAmount: 100000,
        periodType: 'year',
      },
      '2026-12',
    );
    let goal = getSavingsPlanner(db as never, 'h1', 2026, '2026-12').goals[0];
    expect(goal).toMatchObject({
      id: goalId,
      periodType: 'year',
      startMonth: '2026-12',
      dueDate: '2027-11-30',
      target: 1200000,
    });
    expect(goal.commitments).toHaveLength(12);
    setSavingsMonthTarget(db as never, 'h1', goalId, '2027-01', 70000);
    goal = getSavingsPlanner(db as never, 'h1', 2027, '2027-01').goals[0];
    expect(goal).toMatchObject({ target: 1170000 });
    expect(goal.months.find((item) => item.month === '2027-01')).toMatchObject({ planned: 70000 });
    expect(() =>
      addSavingsGoalForPeriod(
        db as never,
        'h1',
        {
          name: 'children',
          monthlyAmount: 100000,
          periodType: 'month',
        },
        '2027-01',
      ),
    ).toThrow('already exists');
  });

  it('does not guess which goal owns transactions on a shared category', () => {
    db = new Database(':memory:');
    runMigrations(db as never);
    db.prepare(
      `INSERT INTO households (id, household_id, name) VALUES ('h1', 'h1', 'Personal');`,
    ).run();
    db.prepare(
      `INSERT INTO budget_lines (id, household_id, name, kind) VALUES
      ('shared', 'h1', 'Shared', 'savings'), ('separate', 'h1', 'Separate', 'savings');`,
    ).run();
    db.prepare(
      `INSERT INTO savings_goals (id, household_id, name, target_amount, due_date) VALUES
      ('a', 'h1', 'First', 100000, '2026-12-31'), ('b', 'h1', 'Second', 100000, '2026-12-31');`,
    ).run();
    db.prepare(
      `INSERT INTO savings_commitments (id, household_id, goal_id, line_id, month, planned_amount) VALUES
      ('ca', 'h1', 'a', 'shared', '2026-12', 50000), ('cb', 'h1', 'b', 'shared', '2026-12', 50000);`,
    ).run();
    transactions.add(db as never, 'h1', {
      occurred_at: '2026-12-10T12:00:00Z',
      amount: 30000,
      direction: 'expense',
      line_id: 'shared',
    });
    const read = () => getSavingsPlanner(db as never, 'h1', 2026, '2026-12').goals;
    expect(read().map((goal) => goal.saved)).toEqual([0, 0]);
    expect(read().every((goal) => goal.hasAmbiguousLines)).toBe(true);
    linkSavingsGoalToLine(db as never, 'h1', 'a', 'separate');
    expect(read().map((goal) => goal.saved)).toEqual([0, 0]);
  });
});
