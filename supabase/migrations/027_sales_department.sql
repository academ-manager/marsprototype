-- =============================================================================
-- MARS SPACE - SALES DEPARTMENT: Head of Sales, Head of Call, call operators and Winback.
-- A lead comes from Marketing -> Head of Sales sees it -> Head of Call shares it out ->
-- a call operator calls (statuses with required fields) -> sold: branch + time, the Admin is told.
-- Not reached after the repeat calls, or not sold -> Winback. Every call goes to the call agent
-- for a review; a call not handed in on time gets a fine of the amount the Head of Sales sets.
-- Run once in Supabase -> SQL Editor, AFTER 026_push_tokens.sql. Safe to run again.
-- =============================================================================

-- 1. Four new roles.
DO $$
DECLARE
  old_name TEXT;
BEGIN
  FOR old_name IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'users'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%role%'
  LOOP
    EXECUTE format('ALTER TABLE users DROP CONSTRAINT %I', old_name);
  END LOOP;
END $$;

ALTER TABLE users ADD CONSTRAINT users_role_check
  CHECK (role IN ('Admin', 'Teacher', 'Tutor', 'Financier', 'Student', 'AcademicManager', 'Owner', 'Auditor',
                  'HeadOfSales', 'HeadOfCall', 'CallOperator', 'Winback'));

-- 2. Settings of the department: one row. The Head of Sales changes them.
--    fine_amount  = the fine for a call not handed in (sum); 0 = no fine yet ("X", set by the Head of Sales)
--    retry_limit  = how many repeat calls before a lead goes to Winback (1 or 2)
--    hand_in_hours = how long an operator has to hand in a call to the call agent
CREATE TABLE IF NOT EXISTS sales_settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  fine_amount INTEGER NOT NULL DEFAULT 0 CHECK (fine_amount >= 0),
  retry_limit INTEGER NOT NULL DEFAULT 1 CHECK (retry_limit BETWEEN 1 AND 2),
  hand_in_hours INTEGER NOT NULL DEFAULT 48 CHECK (hand_in_hours BETWEEN 1 AND 168),
  branches TEXT[] NOT NULL DEFAULT '{}',
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
INSERT INTO sales_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- 3. Leads. status:
--    new          = came from Marketing, not shared out yet
--    assigned     = the Head of Call gave it to an operator
--    not_reached  = called, no answer; a repeat call is due
--    contact      = the client answered
--    sold         = sold: branch and visit time are set, the Admin was told (the end of Sales)
--    not_sold     = refused, with a reason
--    winback      = sent to Winback (not reached after the repeat calls, or not sold)
CREATE TABLE IF NOT EXISTS sales_leads (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  full_name TEXT NOT NULL CHECK (char_length(full_name) BETWEEN 2 AND 120),
  phone TEXT NOT NULL CHECK (phone ~ '^\+?[0-9]{9,15}$'),
  source TEXT NOT NULL DEFAULT 'marketing' CHECK (char_length(source) BETWEEN 2 AND 60),
  course TEXT CHECK (char_length(course) <= 120),
  note TEXT CHECK (char_length(note) <= 1000),
  status TEXT NOT NULL DEFAULT 'new'
    CHECK (status IN ('new', 'assigned', 'not_reached', 'contact', 'sold', 'not_sold', 'winback')),
  operator_id UUID REFERENCES users(id) ON DELETE SET NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  branch TEXT CHECK (char_length(branch) <= 120),
  visit_at TIMESTAMP WITH TIME ZONE,
  lost_reason TEXT CHECK (char_length(lost_reason) <= 500),
  -- Winback: why and when the client left (the dates go to the auditor)
  left_reason TEXT CHECK (char_length(left_reason) <= 1000),
  left_at DATE,
  sent_to_auditor_at TIMESTAMP WITH TIME ZONE,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  CHECK (status <> 'sold' OR (branch IS NOT NULL AND visit_at IS NOT NULL)),
  CHECK (status <> 'not_sold' OR lost_reason IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_sales_leads_status ON sales_leads(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sales_leads_operator ON sales_leads(operator_id, status);
CREATE INDEX IF NOT EXISTS idx_sales_leads_phone ON sales_leads(phone);

-- 4. The story of a lead: every status change with who did it.
CREATE TABLE IF NOT EXISTS sales_lead_events (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  lead_id UUID NOT NULL REFERENCES sales_leads(id) ON DELETE CASCADE,
  actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  from_status TEXT,
  to_status TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_sales_lead_events_lead ON sales_lead_events(lead_id, created_at);

-- 5. Calls. A call with an answer (contact) must be handed in to the call agent:
--    handed_in_at is NULL until the operator gives the transcript. The call agent writes the review.
CREATE TABLE IF NOT EXISTS sales_calls (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  lead_id UUID NOT NULL REFERENCES sales_leads(id) ON DELETE CASCADE,
  operator_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  called_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  due_at TIMESTAMP WITH TIME ZONE NOT NULL,
  handed_in_at TIMESTAMP WITH TIME ZONE,
  transcript TEXT CHECK (char_length(transcript) <= 20000),
  review JSONB,
  fined BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX IF NOT EXISTS idx_sales_calls_operator ON sales_calls(operator_id, called_at DESC);
CREATE INDEX IF NOT EXISTS idx_sales_calls_open ON sales_calls(due_at) WHERE handed_in_at IS NULL;

-- 6. Fines of the department (a call not handed in on time). The CEO is told; the Head of Sales
--    sees them; the Head of Sales or the CEO can cancel one with a reason.
CREATE TABLE IF NOT EXISTS sales_fines (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  call_id UUID NOT NULL UNIQUE REFERENCES sales_calls(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  amount INTEGER NOT NULL CHECK (amount > 0),
  status TEXT NOT NULL DEFAULT 'issued' CHECK (status IN ('issued', 'cancelled')),
  comment TEXT,
  issued_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  closed_at TIMESTAMP WITH TIME ZONE,
  closed_by UUID REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_sales_fines_user ON sales_fines(user_id, issued_at DESC);

-- Same security model as every other table: RLS on, no policies, only the server (service_role) reads and writes.
ALTER TABLE sales_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales_leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales_lead_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales_calls ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales_fines ENABLE ROW LEVEL SECURITY;
