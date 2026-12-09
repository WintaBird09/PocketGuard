ALTER TABLE public.savings_goals
  ADD COLUMN line_id uuid REFERENCES public.budget_lines(id);

ALTER TABLE public.savings_commitments
  ADD COLUMN review_resolution text;
