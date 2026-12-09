-- Run after all migrations in a disposable Supabase database. Everything is rolled back.
BEGIN;

INSERT INTO auth.users (id, aud, role, email, encrypted_password, created_at, updated_at)
VALUES
  ('a1000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'delete-a@example.test', '', now(), now()),
  ('b2000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'delete-b@example.test', '', now(), now());

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"a1000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
SELECT public.bootstrap_household('Account A', 'XAF', 1);
SELECT public.delete_my_account(false);
SELECT set_config('request.jwt.claims', '{"sub":"b2000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
SELECT public.bootstrap_household('Account B', 'XAF', 1);
RESET ROLE;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = 'a1000000-0000-4000-8000-000000000001')
    OR NOT EXISTS (SELECT 1 FROM public.household_members WHERE user_id = 'a1000000-0000-4000-8000-000000000001')
  THEN RAISE EXCEPTION 'Preflight deleted account A.'; END IF;
END;
$$;

INSERT INTO public.budget_lines (id, household_id, name, kind)
SELECT 'c3000000-0000-4000-8000-000000000003', household_id, 'Private', 'expense'
FROM public.household_members WHERE user_id = 'a1000000-0000-4000-8000-000000000001';
INSERT INTO public.transactions (id, household_id, occurred_at, amount, direction, line_id)
SELECT 'd4000000-0000-4000-8000-000000000004', household_id, now(), 10, 'expense',
  'c3000000-0000-4000-8000-000000000003'
FROM public.household_members WHERE user_id = 'a1000000-0000-4000-8000-000000000001';
INSERT INTO public.household_members (id, household_id, user_id)
SELECT 'e5000000-0000-4000-8000-000000000005', household_id, 'b2000000-0000-4000-8000-000000000002'
FROM public.household_members WHERE user_id = 'a1000000-0000-4000-8000-000000000001';

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"a1000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
DO $$
BEGIN
  BEGIN
    PERFORM public.delete_my_account(true);
    RAISE EXCEPTION 'Shared household deletion unexpectedly succeeded.';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM <> 'Account deletion is unavailable for shared households.' THEN RAISE; END IF;
  END;
END;
$$;
RESET ROLE;
DELETE FROM public.household_members WHERE id = 'e5000000-0000-4000-8000-000000000005';

SET LOCAL ROLE authenticated;
SELECT public.delete_my_account(true);
-- A retry using the same still-valid JWT is harmless.
SELECT public.delete_my_account(true);
RESET ROLE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM auth.users WHERE id = 'a1000000-0000-4000-8000-000000000001')
    OR EXISTS (SELECT 1 FROM public.budget_lines WHERE id = 'c3000000-0000-4000-8000-000000000003')
    OR EXISTS (SELECT 1 FROM public.transactions WHERE id = 'd4000000-0000-4000-8000-000000000004')
    OR EXISTS (SELECT 1 FROM public.household_members WHERE user_id = 'a1000000-0000-4000-8000-000000000001')
  THEN RAISE EXCEPTION 'Account A data remains.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = 'b2000000-0000-4000-8000-000000000002')
    OR NOT EXISTS (SELECT 1 FROM public.household_members WHERE user_id = 'b2000000-0000-4000-8000-000000000002')
  THEN RAISE EXCEPTION 'Account B was affected.'; END IF;
END;
$$;

ROLLBACK;
