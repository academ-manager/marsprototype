-- =============================================================================
-- MARS SPACE - RECEIPTS: a photo or PDF of the receipt of an expense (rule EXPENSE_NO_DOC in docs/audit-catalog.md).
-- Run once in Supabase -> SQL Editor. Needs 015. Safe to run again.
-- =============================================================================

-- The path in the bucket. NULL = there is no receipt yet.
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS receipt_path TEXT;

-- Private bucket: nobody can read a file without a signed link made by the server.
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('receipts', 'receipts', false, 4194304)
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = 4194304;
