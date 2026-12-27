-- =============================================================================
-- MARS SPACE - DEBT DECISIONS. What the CEO decided about a student who does not pay.
-- wait = the lessons go on until a day, freeze = pause the student, stop = end the lessons.
-- The site only writes the decision down: a person freezes the student or takes them out of the group.
-- Rows are only added, the last one counts.
-- Run once in Supabase -> SQL Editor. Needs 001. Safe to run again.
-- =============================================================================

CREATE TABLE IF NOT EXISTS debt_decisions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  student_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  decision TEXT NOT NULL CHECK (decision IN ('wait', 'freeze', 'stop')),
  until_date DATE,
  note TEXT,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  CHECK ((decision = 'wait') = (until_date IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS idx_debt_decisions_student ON debt_decisions(student_id, created_at DESC);

-- Only the backend (service_role) may touch this table; anon key gets nothing.
ALTER TABLE debt_decisions ENABLE ROW LEVEL SECURITY;
