ALTER TABLE public.savings_goals
  ADD COLUMN period_type text CHECK (period_type IS NULL OR period_type IN ('month', 'year')),
  ADD COLUMN start_month text CHECK (start_month IS NULL OR start_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');
