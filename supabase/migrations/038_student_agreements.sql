-- =============================================================================
-- MARS SPACE - AGREEMENTS: what a student agreed to pay for a month, and on which day.
-- It only tells when to remind and how much money may still come. The debt is still counted from the balance,
-- and the price of a lesson does not change.
-- Run once in Supabase -> SQL Editor. Needs 001 and 003. Safe to run again.
-- =============================================================================

-- An agreement is valid from its month until the next row of the same student,
-- so a new price does not change the months before it.
CREATE TABLE IF NOT EXISTS student_agreements (
  student_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  from_month TEXT NOT NULL CHECK (from_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  amount NUMERIC(12,0) NOT NULL CHECK (amount > 0),
  -- Up to 28: every month has this day.
  pay_day INTEGER NOT NULL CHECK (pay_day BETWEEN 1 AND 28),
  note TEXT CHECK (length(note) <= 200),
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  PRIMARY KEY (student_id, from_month)
);

-- Only the backend (service_role) may touch this table; anon key gets nothing.
ALTER TABLE student_agreements ENABLE ROW LEVEL SECURITY;
