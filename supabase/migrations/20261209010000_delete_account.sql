CREATE OR REPLACE FUNCTION public.delete_my_account(p_confirm boolean DEFAULT false)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  requesting_user_id uuid := (SELECT auth.uid());
BEGIN
  IF requesting_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication is required.'
      USING ERRCODE = '42501';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(requesting_user_id::text, 0)
  );

  IF EXISTS (
    SELECT 1
    FROM public.household_members AS own_member
    JOIN public.household_members AS other_member
      ON other_member.household_id = own_member.household_id
     AND other_member.user_id <> requesting_user_id
    WHERE own_member.user_id = requesting_user_id
  ) THEN
    RAISE EXCEPTION 'Account deletion is unavailable for shared households.'
      USING ERRCODE = '42501';
  END IF;

  IF p_confirm IS DISTINCT FROM true THEN
    RETURN;
  END IF;

  DELETE FROM public.households
  WHERE id IN (
    SELECT member.household_id
    FROM public.household_members AS member
    WHERE member.user_id = requesting_user_id
  );

  DELETE FROM auth.users WHERE id = requesting_user_id;
END;
$$;

REVOKE ALL ON FUNCTION public.delete_my_account(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_my_account(boolean) TO authenticated;
