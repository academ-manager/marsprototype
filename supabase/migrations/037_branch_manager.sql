-- =============================================================================
-- MARS SPACE - ROLE 'BranchManager'
-- The manager of a branch asks for a purchase and sees only their own requests.
-- The role is added to the list that is in the database now, so roles added by other branches of the code stay.
-- Run once in Supabase -> SQL Editor. Needs 031. Safe to run again.
-- =============================================================================
DO $$
DECLARE v_roles TEXT;
BEGIN
  SELECT string_agg(DISTINCT quote_literal(m[1]), ', ') INTO v_roles
  FROM pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '''([A-Za-z]+)''', 'g') AS m
  WHERE c.conrelid = 'public.users'::regclass AND c.conname = 'users_role_check';
  IF v_roles IS NULL THEN RAISE EXCEPTION 'users_role_check not found: run the earlier migrations first'; END IF;
  IF position('''BranchManager''' IN v_roles) > 0 THEN RETURN; END IF;

  ALTER TABLE public.users DROP CONSTRAINT users_role_check;
  EXECUTE format('ALTER TABLE public.users ADD CONSTRAINT users_role_check CHECK (role IN (%s, ''BranchManager''))', v_roles);
END $$;
