-- =============================================================================
-- MARS SPACE - PURCHASE REQUESTS AND BUDGET
-- The Financier asks, the CEO (role Owner) decides, a person pays, the receipt is written down.
-- The site never moves money: a paid request only becomes a row in "expenses".
-- Run once in Supabase -> SQL Editor. Needs 001 and 015. Safe to run again.
-- =============================================================================

-- The limit of a month for one category of expenses. Set by the CEO.
CREATE TABLE IF NOT EXISTS expense_budgets (
  month TEXT NOT NULL CHECK (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  category TEXT NOT NULL CHECK (category IN ('rent', 'salaries', 'advertising', 'utilities', 'materials', 'other')),
  amount NUMERIC(12,0) NOT NULL CHECK (amount >= 0),
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  PRIMARY KEY (month, category)
);

CREATE TABLE IF NOT EXISTS purchase_requests (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  category TEXT NOT NULL CHECK (category IN ('rent', 'salaries', 'advertising', 'utilities', 'materials', 'other')),
  item TEXT NOT NULL CHECK (length(item) BETWEEN 1 AND 100),
  amount NUMERIC(12,0) NOT NULL CHECK (amount > 0 AND amount < 10000000000),
  reason TEXT,
  has_document BOOLEAN NOT NULL DEFAULT false,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'approved', 'rejected', 'paid')),
  -- Grows with every edit: the CEO decides on exactly the text and the amount that were on the screen.
  version INTEGER NOT NULL DEFAULT 1,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  decided_by UUID REFERENCES users(id) ON DELETE SET NULL,
  decided_at TIMESTAMP WITH TIME ZONE,
  decision_note TEXT,
  -- A small purchase inside the limit of the CEO: approved by the rule, decided_by stays empty.
  auto_approved BOOLEAN NOT NULL DEFAULT false,
  receipt_amount NUMERIC(12,0) CHECK (receipt_amount > 0 AND receipt_amount < 10000000000),
  paid_by UUID REFERENCES users(id) ON DELETE SET NULL,
  paid_at TIMESTAMP WITH TIME ZONE,
  -- RESTRICT: the expense of a paid request cannot be deleted.
  expense_id UUID UNIQUE REFERENCES expenses(id) ON DELETE RESTRICT,
  CHECK ((status = 'paid') = (receipt_amount IS NOT NULL AND expense_id IS NOT NULL)),
  CHECK (status <> 'rejected' OR decision_note IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_purchase_requests_status ON purchase_requests(status, created_at DESC);

-- Numbers the CEO sets for the finance pages. purchase_free_limit: up to this sum a purchase needs no decision (0 = off).
CREATE TABLE IF NOT EXISTS finance_settings (
  key TEXT PRIMARY KEY CHECK (key IN ('purchase_free_limit')),
  amount NUMERIC(12,0) NOT NULL CHECK (amount >= 0),
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

ALTER TABLE finance_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE expense_budgets ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchase_requests ENABLE ROW LEVEL SECURITY;

-- Writes the receipt and makes the expense in one step, so there is never one without the other.
CREATE OR REPLACE FUNCTION pay_purchase(p_id UUID, p_receipt NUMERIC, p_date DATE, p_by UUID)
RETURNS JSONB AS $$
DECLARE v_request purchase_requests%ROWTYPE; v_expense UUID;
BEGIN
  SELECT * INTO v_request FROM purchase_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'REQUEST_NOT_FOUND'); END IF;
  IF v_request.status <> 'approved' THEN RETURN jsonb_build_object('success', false, 'error', 'REQUEST_WRONG_STEP'); END IF;

  INSERT INTO expenses (category, amount, expense_date, comment, created_by)
  VALUES (v_request.category, p_receipt, p_date, v_request.item, p_by) RETURNING id INTO v_expense;

  UPDATE purchase_requests
  SET status = 'paid', receipt_amount = p_receipt, paid_by = p_by, paid_at = NOW(), expense_id = v_expense
  WHERE id = p_id;
  RETURN jsonb_build_object('success', true, 'expense_id', v_expense);
END;
$$ LANGUAGE plpgsql;

REVOKE ALL ON FUNCTION pay_purchase(UUID, NUMERIC, DATE, UUID) FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION pay_purchase(UUID, NUMERIC, DATE, UUID) FROM anon, authenticated;
    GRANT EXECUTE ON FUNCTION pay_purchase(UUID, NUMERIC, DATE, UUID) TO service_role;
  END IF;
END $$;
