-- =============================================================================
-- MARS SPACE - CANCEL A PAYMENT that was written twice.
-- The row moves out of "payments", so every report counts the income right, and stays here with who, when and why.
-- The site never moves money: this corrects a record only.
-- Run once in Supabase -> SQL Editor. Needs 001 and 006. Safe to run again.
-- =============================================================================

CREATE TABLE IF NOT EXISTS cancelled_payments (
  id UUID PRIMARY KEY, -- the same id the payment had
  student_id UUID REFERENCES users(id) ON DELETE SET NULL,
  group_id UUID REFERENCES groups(id) ON DELETE SET NULL,
  amount NUMERIC(12,2) NOT NULL,
  period TEXT NOT NULL,
  method TEXT,
  note TEXT,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  paid_at TIMESTAMP WITH TIME ZONE,
  reason TEXT NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 200),
  cancelled_by UUID REFERENCES users(id) ON DELETE SET NULL,
  cancelled_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

ALTER TABLE cancelled_payments ENABLE ROW LEVEL SECURITY;

-- Moves the payment in one step: it is never lost and never in both tables.
CREATE OR REPLACE FUNCTION cancel_payment(p_id UUID, p_reason TEXT, p_by UUID)
RETURNS JSONB AS $$
DECLARE v_row payments%ROWTYPE;
BEGIN
  DELETE FROM payments WHERE id = p_id RETURNING * INTO v_row;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'PAYMENT_NOT_FOUND'); END IF;

  INSERT INTO cancelled_payments (id, student_id, group_id, amount, period, method, note, created_by, paid_at, reason, cancelled_by)
  VALUES (v_row.id, v_row.student_id, v_row.group_id, v_row.amount, v_row.period, v_row.method, v_row.note, v_row.created_by, v_row.paid_at, p_reason, p_by);
  RETURN jsonb_build_object('success', true);
END;
$$ LANGUAGE plpgsql;

REVOKE ALL ON FUNCTION cancel_payment(UUID, TEXT, UUID) FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION cancel_payment(UUID, TEXT, UUID) FROM anon, authenticated;
    GRANT EXECUTE ON FUNCTION cancel_payment(UUID, TEXT, UUID) TO service_role;
  END IF;
END $$;
