-- Acesso do colaborador: data de nascimento na ficha (para o PIN por defeito
-- do PDA), palavra-passe temporária com troca obrigatória e PIN por defeito
-- válido só até à primeira entrada no quiosque.
-- Só se guardam hashes; nunca a temporária nem o PIN em claro.

ALTER TABLE staff
  ADD COLUMN IF NOT EXISTS birth_date DATE,
  ADD COLUMN IF NOT EXISTS pda_pin_must_change BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE staff_logins
  ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS temporary_password_expires_at TIMESTAMPTZ;

-- Sessões separadas por área: trabalho curto (desktop_idle_minutes, 20 por
-- defeito), página pessoal longa (480 = 8 h de inatividade por defeito),
-- PDA muito curto (pda_idle_minutes, 5 por defeito).
ALTER TABLE facility_settings
  ADD COLUMN IF NOT EXISTS personal_idle_minutes INTEGER NOT NULL DEFAULT 480
    CHECK (personal_idle_minutes BETWEEN 30 AND 1440);
