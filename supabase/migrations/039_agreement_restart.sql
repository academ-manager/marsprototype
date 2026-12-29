-- true = the months before this agreement are not asked for: the student was frozen or came back after a break.
ALTER TABLE student_agreements ADD COLUMN IF NOT EXISTS restart BOOLEAN NOT NULL DEFAULT FALSE;
