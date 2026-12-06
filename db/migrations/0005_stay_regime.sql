-- Migração aditiva 0005 — ADR-0010: regime de estadia do utente.
-- Idempotente. Não altera 0001_initial.sql nem docs/SCHEMA.sql.

ALTER TABLE residents
  ADD COLUMN IF NOT EXISTS stay_regime TEXT NOT NULL DEFAULT 'permanente';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'residents_stay_regime_check'
  ) THEN
    ALTER TABLE residents
      ADD CONSTRAINT residents_stay_regime_check
      CHECK (stay_regime IN ('permanente', 'centro_dia', 'fim_de_semana'));
  END IF;
END $$;
