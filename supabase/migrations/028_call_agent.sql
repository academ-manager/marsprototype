-- =============================================================================
-- MARS SPACE - CALL AGENT: recordings, forbidden words, the auditor decides about fines.
-- An operator uploads the recording of a call -> it waits in a queue -> the transcription computer
-- (see docs/call-agent.md) takes it and gives back the text with the speakers -> the call agent reviews it ->
-- forbidden words become cases -> the Auditor confirms or rejects each case. A fine exists only when the
-- auditor approved this version of the list, confirmed the case, and the amount is set.
-- Run once in Supabase -> SQL Editor, AFTER 027_sales_department.sql. Safe to run again.
-- =============================================================================

-- 1. The recording of a call and its transcription.
ALTER TABLE sales_calls ADD COLUMN IF NOT EXISTS audio_path TEXT;
ALTER TABLE sales_calls ADD COLUMN IF NOT EXISTS audio_hash TEXT;
ALTER TABLE sales_calls ADD COLUMN IF NOT EXISTS audio_status TEXT NOT NULL DEFAULT 'none';
ALTER TABLE sales_calls ADD COLUMN IF NOT EXISTS audio_error TEXT;
ALTER TABLE sales_calls ADD COLUMN IF NOT EXISTS audio_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sales_calls ADD COLUMN IF NOT EXISTS audio_taken_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE sales_calls ADD COLUMN IF NOT EXISTS language TEXT NOT NULL DEFAULT 'uz';
ALTER TABLE sales_calls ADD COLUMN IF NOT EXISTS segments JSONB;
ALTER TABLE sales_calls ADD COLUMN IF NOT EXISTS operator_reply TEXT;
ALTER TABLE sales_calls ADD COLUMN IF NOT EXISTS operator_replied_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE sales_calls ADD COLUMN IF NOT EXISTS late_reported BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE sales_calls DROP CONSTRAINT IF EXISTS sales_calls_audio_status_check;
ALTER TABLE sales_calls ADD CONSTRAINT sales_calls_audio_status_check CHECK (audio_status IN ('none', 'queued', 'working', 'done', 'failed'));
ALTER TABLE sales_calls DROP CONSTRAINT IF EXISTS sales_calls_language_check;
ALTER TABLE sales_calls ADD CONSTRAINT sales_calls_language_check CHECK (language IN ('uz', 'ru'));
ALTER TABLE sales_calls DROP CONSTRAINT IF EXISTS sales_calls_operator_reply_check;
ALTER TABLE sales_calls ADD CONSTRAINT sales_calls_operator_reply_check CHECK (operator_reply IN ('agree', 'dispute'));
ALTER TABLE sales_calls DROP COLUMN IF EXISTS fined;
-- The same recording cannot be handed in for two calls.
CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_calls_audio_hash ON sales_calls(audio_hash);
CREATE INDEX IF NOT EXISTS idx_sales_calls_queue ON sales_calls(handed_in_at) WHERE audio_status IN ('queued', 'working');

-- 2. The amounts are now part of the list the auditor approves; which channel of a recording is the operator.
ALTER TABLE sales_settings DROP COLUMN IF EXISTS fine_amount;
ALTER TABLE sales_settings ADD COLUMN IF NOT EXISTS operator_channel TEXT NOT NULL DEFAULT 'left';
ALTER TABLE sales_settings DROP CONSTRAINT IF EXISTS sales_settings_operator_channel_check;
ALTER TABLE sales_settings ADD CONSTRAINT sales_settings_operator_channel_check CHECK (operator_channel IN ('left', 'right'));

-- 3. The rules of a call: the script, the forbidden words, the amounts. Every change is a new version,
--    and a new version must be approved by the auditor again.
CREATE TABLE IF NOT EXISTS sales_call_rules (
  version INTEGER PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  rules JSONB NOT NULL,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  approved_at TIMESTAMP WITH TIME ZONE
);

-- 4. Cases found by the call agent.
--    advice = only advice, no fine · pending / disputed = waits for the auditor
--    fined · confirmed = true, but the amount is not set, so no fine · rejected
CREATE TABLE IF NOT EXISTS sales_violations (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  call_id UUID NOT NULL REFERENCES sales_calls(id) ON DELETE CASCADE,
  operator_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  category TEXT NOT NULL,
  word TEXT NOT NULL DEFAULT '',
  quote TEXT NOT NULL DEFAULT '',
  at_second NUMERIC NOT NULL DEFAULT 0,
  speaker TEXT NOT NULL DEFAULT 'unknown' CHECK (speaker IN ('operator', 'unknown')),
  confirmed_twice BOOLEAN,
  status TEXT NOT NULL CHECK (status IN ('advice', 'pending', 'disputed', 'fined', 'confirmed', 'rejected')),
  dispute TEXT CHECK (char_length(dispute) <= 500),
  comment TEXT CHECK (char_length(comment) <= 500),
  decided_by UUID REFERENCES users(id) ON DELETE SET NULL,
  decided_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  UNIQUE (call_id, category, word, at_second)
);
CREATE INDEX IF NOT EXISTS idx_sales_violations_status ON sales_violations(status, created_at);

-- 5. A fine belongs to one case (a call may have several).
ALTER TABLE sales_fines DROP CONSTRAINT IF EXISTS sales_fines_call_id_key;
ALTER TABLE sales_fines ADD COLUMN IF NOT EXISTS violation_id UUID REFERENCES sales_violations(id) ON DELETE CASCADE;
CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_fines_violation ON sales_fines(violation_id);

-- 6. The private store of the recordings (up to 4 MB each, like the resumes).
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('sales-calls', 'sales-calls', false, 4194304)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE sales_call_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales_violations ENABLE ROW LEVEL SECURITY;
