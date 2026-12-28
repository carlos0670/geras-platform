-- Fechos como recibo: desconto explícito da falta e reabertura com duas pessoas.
ALTER TABLE timesheet_closing_lines
  ADD COLUMN IF NOT EXISTS absence_deduction_cents BIGINT;

ALTER TABLE timesheet_closings
  ADD COLUMN IF NOT EXISTS reopened_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_reopened_by UUID REFERENCES staff(id),
  ADD COLUMN IF NOT EXISTS last_reopened_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_reopen_reason TEXT;
