-- =============================================================================
-- MARS SPACE - PAYROLL: how much a teacher earned in a month (lessons x price of a lesson), and taxes as an expense.
-- Lessons, fines and paid salaries are already in the database; only the price and the bonus are new.
-- Run once in Supabase -> SQL Editor. Needs 006, 013, 015, 020, 031 and 032. Safe to run again.
-- =============================================================================

-- 1. PRICE OF A LESSON. It is valid from its month until the next row of the same teacher,
-- so a new price does not change the months that are already paid. Only the CEO sets it.
CREATE TABLE IF NOT EXISTS teacher_rates (
  teacher_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  from_month TEXT NOT NULL CHECK (from_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  per_lesson NUMERIC(12,0) NOT NULL CHECK (per_lesson > 0),
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  PRIMARY KEY (teacher_id, from_month)
);

-- 2. BONUS: one per teacher and month, always with a reason. 0 = taken back.
CREATE TABLE IF NOT EXISTS teacher_bonuses (
  teacher_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  period TEXT NOT NULL CHECK (period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  amount NUMERIC(12,0) NOT NULL CHECK (amount >= 0),
  reason TEXT NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 200),
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  PRIMARY KEY (teacher_id, period)
);

ALTER TABLE teacher_rates ENABLE ROW LEVEL SECURITY;
ALTER TABLE teacher_bonuses ENABLE ROW LEVEL SECURITY;

-- 3. TAXES get their own category, so they are not hidden in "other".
ALTER TABLE expenses DROP CONSTRAINT IF EXISTS expenses_category_check;
ALTER TABLE expenses ADD CONSTRAINT expenses_category_check
  CHECK (category IN ('rent', 'salaries', 'advertising', 'utilities', 'materials', 'taxes', 'other'));
ALTER TABLE expense_budgets DROP CONSTRAINT IF EXISTS expense_budgets_category_check;
ALTER TABLE expense_budgets ADD CONSTRAINT expense_budgets_category_check
  CHECK (category IN ('rent', 'salaries', 'advertising', 'utilities', 'materials', 'taxes', 'other'));
ALTER TABLE purchase_requests DROP CONSTRAINT IF EXISTS purchase_requests_category_check;
ALTER TABLE purchase_requests ADD CONSTRAINT purchase_requests_category_check
  CHECK (category IN ('rent', 'salaries', 'advertising', 'utilities', 'materials', 'taxes', 'other'));
ALTER TABLE planned_payments DROP CONSTRAINT IF EXISTS planned_payments_category_check;
ALTER TABLE planned_payments ADD CONSTRAINT planned_payments_category_check
  CHECK (category IN ('rent', 'salaries', 'advertising', 'utilities', 'materials', 'taxes', 'other', 'teacher_salaries'));
