-- =============================================================================
-- MARS SPACE - PAYMENT PLAN: what the school has to pay, and when (rent, utilities, taxes, salaries).
-- The site never moves money. A paid row becomes an expense; a teacher salary is paid on the Salaries page
-- and the plan reads it from teacher_salaries, so the same money is never written twice.
-- Run once in Supabase -> SQL Editor. Needs 001, 006 and 015. Safe to run again.
-- =============================================================================

CREATE TABLE IF NOT EXISTS planned_payments (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 100),
  category TEXT NOT NULL CHECK (category IN ('rent', 'salaries', 'advertising', 'utilities', 'materials', 'other', 'teacher_salaries')),
  -- NULL = not known yet. The site shows it as unknown and does not guess.
  amount NUMERIC(12,0) CHECK (amount > 0 AND amount < 10000000000),
  due_date DATE,
  teacher_id UUID REFERENCES users(id) ON DELETE CASCADE,
  period TEXT CHECK (period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'paid')),
  paid_at TIMESTAMP WITH TIME ZONE,
  -- RESTRICT: the expense of a paid row cannot be deleted.
  expense_id UUID UNIQUE REFERENCES expenses(id) ON DELETE RESTRICT,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  CHECK ((category = 'teacher_salaries') = (teacher_id IS NOT NULL AND period IS NOT NULL)),
  CHECK ((status = 'paid') = (expense_id IS NOT NULL AND paid_at IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS idx_planned_payments_status ON planned_payments(status, due_date);
-- One row per teacher and month.
CREATE UNIQUE INDEX IF NOT EXISTS idx_planned_payments_teacher ON planned_payments(teacher_id, period) WHERE teacher_id IS NOT NULL;

ALTER TABLE planned_payments ENABLE ROW LEVEL SECURITY;

-- Marks a row as paid and makes the expense in one step.
CREATE OR REPLACE FUNCTION pay_planned(p_id UUID, p_amount NUMERIC, p_date DATE, p_by UUID)
RETURNS JSONB AS $$
DECLARE v_row planned_payments%ROWTYPE; v_expense UUID;
BEGIN
  SELECT * INTO v_row FROM planned_payments WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'PLAN_NOT_FOUND'); END IF;
  IF v_row.category = 'teacher_salaries' THEN RETURN jsonb_build_object('success', false, 'error', 'PLAN_IS_SALARY'); END IF;
  IF v_row.status <> 'open' THEN RETURN jsonb_build_object('success', false, 'error', 'PLAN_ALREADY_PAID'); END IF;

  INSERT INTO expenses (category, amount, expense_date, comment, created_by)
  VALUES (v_row.category, p_amount, p_date, v_row.title, p_by) RETURNING id INTO v_expense;

  UPDATE planned_payments SET status = 'paid', paid_at = NOW(), expense_id = v_expense WHERE id = p_id;
  RETURN jsonb_build_object('success', true, 'expense_id', v_expense);
END;
$$ LANGUAGE plpgsql;

REVOKE ALL ON FUNCTION pay_planned(UUID, NUMERIC, DATE, UUID) FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION pay_planned(UUID, NUMERIC, DATE, UUID) FROM anon, authenticated;
    GRANT EXECUTE ON FUNCTION pay_planned(UUID, NUMERIC, DATE, UUID) TO service_role;
  END IF;
END $$;
