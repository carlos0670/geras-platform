-- Migração aditiva 0004 — duração diária do turno em minutos.
-- Idempotente. Não altera 0001_initial.sql nem docs/SCHEMA.sql.

ALTER TABLE staff
  ADD COLUMN IF NOT EXISTS daily_shift_minutes INTEGER NOT NULL DEFAULT 480;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'staff_daily_shift_minutes_check'
  ) THEN
    ALTER TABLE staff
      ADD CONSTRAINT staff_daily_shift_minutes_check
      CHECK (daily_shift_minutes BETWEEN 60 AND 1440);
  END IF;
END $$;
