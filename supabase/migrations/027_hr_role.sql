-- Allow the HR role for candidate application management.
BEGIN;
ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE public.users ADD CONSTRAINT users_role_check
  CHECK (role IN ('Admin', 'Teacher', 'Tutor', 'Financier', 'Student', 'AcademicManager', 'Owner', 'Auditor', 'HR'));
COMMIT;
