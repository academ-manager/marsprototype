-- =============================================================================
-- MARS SPACE - DEBT CALLS AND CASH COUNTS. Financier and Admin only.
-- 1. debt_calls: what a student in debt (or a parent) answered on the phone. Rows are only added.
-- 2. cash_counts: the cash a person counted at the end of a day, to compare with the payments.
-- Run once in Supabase -> SQL Editor. Needs 001, 003 and 012. Safe to run again.
-- =============================================================================

CREATE TABLE IF NOT EXISTS debt_calls (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  student_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  result TEXT NOT NULL CHECK (result IN ('no_answer', 'promised', 'refused')),
  promise_date DATE,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  CHECK ((result = 'promised') = (promise_date IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS idx_debt_calls_student ON debt_calls(student_id, created_at DESC);

CREATE TABLE IF NOT EXISTS cash_counts (
  count_date DATE PRIMARY KEY,
  counted NUMERIC(14,0) NOT NULL CHECK (counted >= 0),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- Only the backend (service_role) may touch these tables; anon key gets nothing.
ALTER TABLE debt_calls ENABLE ROW LEVEL SECURITY;
ALTER TABLE cash_counts ENABLE ROW LEVEL SECURITY;
