-- Migração aditiva 0003 — ADR-0009: Tickets Internos, Coordenação Multi-Setor e Privacidade por Setor.
-- Regras: idempotente, nunca altera 0001_initial.sql nem docs/SCHEMA.sql, todas as tabelas novas têm facility_id UUID NOT NULL.

ALTER TABLE residents
  ADD COLUMN IF NOT EXISTS salutation TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'residents_salutation_check'
  ) THEN
    ALTER TABLE residents
      ADD CONSTRAINT residents_salutation_check
      CHECK (salutation IS NULL OR salutation IN ('Sr.', 'Sra.', 'D.ª'));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS ticket_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  default_sectors JSONB NOT NULL DEFAULT '[]'::jsonb,
  default_order INTEGER NOT NULL DEFAULT 100,
  is_avaria BOOLEAN NOT NULL DEFAULT FALSE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (facility_id, code)
);

CREATE TABLE IF NOT EXISTS tickets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  template_id UUID REFERENCES ticket_templates(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto', 'em_curso', 'aguardando_info', 'aguardando_confirmacao', 'concluido', 'cancelado')),
  closure_mode TEXT NOT NULL CHECK (closure_mode IN ('internal', 'requester_confirmation')),
  source TEXT NOT NULL DEFAULT 'panel' CHECK (source IN ('panel', 'pda', 'system')),
  resident_id UUID REFERENCES residents(id) ON DELETE SET NULL,
  resident_safe_label TEXT,
  room_code TEXT,
  maintenance_order_id UUID REFERENCES maintenance_orders(id) ON DELETE SET NULL,
  requester_staff_id UUID NOT NULL REFERENCES staff(id),
  requester_sector TEXT,
  closed_by UUID REFERENCES staff(id),
  closed_at TIMESTAMPTZ,
  cancel_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (facility_id, code)
);

CREATE INDEX IF NOT EXISTS idx_tickets_facility_status_created
  ON tickets (facility_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_tickets_facility_template_created
  ON tickets (facility_id, template_id, created_at DESC);

CREATE TABLE IF NOT EXISTS ticket_subtasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  ticket_id UUID NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  sector TEXT NOT NULL CHECK (sector IN ('rececao', 'financeiro', 'manutencao', 'enfermagem', 'cuidados', 'direcao')),
  title TEXT NOT NULL,
  sector_instructions TEXT NOT NULL DEFAULT '',
  required BOOLEAN NOT NULL DEFAULT TRUE,
  status TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'em_curso', 'concluida')),
  completed_by UUID REFERENCES staff(id),
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ticket_subtasks_facility_sector_status
  ON ticket_subtasks (facility_id, sector, status);

CREATE TABLE IF NOT EXISTS ticket_comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  ticket_id UUID NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  subtask_id UUID REFERENCES ticket_subtasks(id) ON DELETE CASCADE,
  visibility TEXT NOT NULL DEFAULT 'general' CHECK (visibility IN ('general', 'sector_only')),
  sector TEXT CHECK (sector IS NULL OR sector IN ('rececao', 'financeiro', 'manutencao', 'enfermagem', 'cuidados', 'direcao')),
  author_staff_id UUID NOT NULL REFERENCES staff(id),
  body TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'comment' CHECK (kind IN ('comment', 'reopen', 'info_request', 'system')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ticket_comments_facility_ticket
  ON ticket_comments (facility_id, ticket_id, created_at ASC);

-- Semear o 8.º perfil template (chefia_cuidados) e permissões tickets.* nos lares já existentes.
INSERT INTO roles (facility_id, code, name, is_system)
SELECT f.id, 'chefia_cuidados', 'Cuidadora Chefe', TRUE
FROM facilities f
ON CONFLICT (facility_id, code) DO NOTHING;

INSERT INTO role_permissions (facility_id, role_id, permission)
SELECT r.facility_id, r.id, p.permission
FROM roles r
CROSS JOIN (
  VALUES
    ('dashboard.view'),
    ('pda.record.create'),
    ('maintenance.order.create'),
    ('tickets.create'),
    ('tickets.own_sector.view'),
    ('tickets.own_sector.manage')
) AS p(permission)
WHERE r.code = 'chefia_cuidados'
ON CONFLICT (facility_id, role_id, permission) DO NOTHING;

INSERT INTO role_permissions (facility_id, role_id, permission)
SELECT r.facility_id, r.id, p.permission
FROM roles r
CROSS JOIN (
  VALUES
    ('tickets.create'),
    ('tickets.own_sector.view'),
    ('tickets.own_sector.manage'),
    ('tickets.all.view'),
    ('tickets.admin')
) AS p(permission)
WHERE r.code IN ('admin', 'direcao')
ON CONFLICT (facility_id, role_id, permission) DO NOTHING;

INSERT INTO role_permissions (facility_id, role_id, permission)
SELECT r.facility_id, r.id, p.permission
FROM roles r
CROSS JOIN (
  VALUES
    ('tickets.create'),
    ('tickets.own_sector.view'),
    ('tickets.own_sector.manage')
) AS p(permission)
WHERE r.code IN ('enfermagem', 'rececao', 'financeiro', 'manutencao')
ON CONFLICT (facility_id, role_id, permission) DO NOTHING;

-- Semear os 5 templates iniciais por lar (ordenados por uso nos últimos 90 dias, fallback default_order ASC).
INSERT INTO ticket_templates (facility_id, code, name, description, default_sectors, default_order, is_avaria)
SELECT f.id, t.code, t.name, t.description, t.default_sectors::jsonb, t.default_order, t.is_avaria
FROM facilities f
CROSS JOIN (
  VALUES
    (
      'admissao',
      'Admissão de Utente',
      'Coordenação multi-setor para preparação de quarto, contrato, acolhimento clínico e equipa de turno.',
      '["rececao","financeiro","manutencao","enfermagem","cuidados"]',
      10,
      FALSE
    ),
    (
      'mudanca_quarto',
      'Mudança de Quarto',
      'Transferência interna de quarto com preparação física, alinhamento de cuidados e revisão contratual.',
      '["direcao","enfermagem","cuidados","manutencao","rececao","financeiro"]',
      20,
      FALSE
    ),
    (
      'alta',
      'Alta / Saída',
      'Encerramento coordenado de estadia, acerto financeiro, entrega de pertences e higienização do quarto.',
      '["direcao","enfermagem","cuidados","financeiro","rececao","manutencao"]',
      30,
      FALSE
    ),
    (
      'vistoria',
      'Vistoria',
      'Verificação periódica ou extraordinária de instalações, conformidade clínica e operacional.',
      '["direcao","enfermagem","manutencao","cuidados","financeiro"]',
      40,
      FALSE
    ),
    (
      'avaria',
      'Avaria',
      'Atalho integrado com Manutenção; cria ordem de manutenção e opcionalmente coordena outros setores.',
      '["manutencao"]',
      50,
      TRUE
    )
) AS t(code, name, description, default_sectors, default_order, is_avaria)
ON CONFLICT (facility_id, code) DO NOTHING;
