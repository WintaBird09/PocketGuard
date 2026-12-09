ALTER TABLE public.transactions
  ADD COLUMN savings_goal_id uuid REFERENCES public.savings_goals(id);

ALTER TABLE public.transactions
  DROP CONSTRAINT transactions_direction_check;

ALTER TABLE public.transactions
  ADD CONSTRAINT transactions_direction_check
  CHECK (direction IN ('expense', 'income', 'transfer', 'savings'));
