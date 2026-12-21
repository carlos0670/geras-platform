-- =============================================================================
-- G.E.R.A.S. — Migração Inicial Limpa (0001_initial.sql)
-- SGBD: PostgreSQL 16+
-- Convenções:
--   - UUID v4/v7 nas chaves primárias
--   - facility_id NOT NULL em todas as tabelas de domínio (ADR-0002)
--   - Valores monetários em cêntimos BIGINT (_cents) e taxas em basis points (_bps) (ADR-0005)
--   - Timestamps sempre TIMESTAMPTZ em UTC
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- -----------------------------------------------------------------------------
-- 1. NÚCLEO, CONFIGURAÇÃO DO LAR & IDENTIDADE VISUAL
-- -----------------------------------------------------------------------------

CREATE TABLE facilities (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name                   TEXT NOT NULL,
  legal_name             TEXT,
  tax_id                 TEXT,                           -- NIF da instituição
  address                TEXT,
  postal_code            TEXT,
  city                   TEXT,
  municipality           TEXT,                           -- para feriado municipal
  phone                  TEXT,
  email                  TEXT,
  invoice_series_prefix  TEXT NOT NULL DEFAULT 'FT',
  launch_on              DATE,
  visit_hours_start      TIME NOT NULL DEFAULT '09:00',
  visit_hours_end        TIME NOT NULL DEFAULT '19:00',
  -- Identidade Visual White-Label (sobrescreve defaults do theme.config.ts)
  brand_logo_attachment_id UUID,
  brand_primary_hex      TEXT NOT NULL DEFAULT '#1b4332',
  brand_primary_deep_hex TEXT NOT NULL DEFAULT '#0f281e',
  brand_subtle_hex       TEXT NOT NULL DEFAULT '#e9f2ec',
  brand_paper_hex        TEXT NOT NULL DEFAULT '#f4f6f4',
  active                 BOOLEAN NOT NULL DEFAULT TRUE,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE facility_settings (
  facility_id               UUID PRIMARY KEY REFERENCES facilities(id) ON DELETE CASCADE,
  -- Sessão
  desktop_idle_minutes      INTEGER NOT NULL DEFAULT 20 CHECK (desktop_idle_minutes BETWEEN 5 AND 120),
  pda_idle_minutes          INTEGER NOT NULL DEFAULT 5  CHECK (pda_idle_minutes BETWEEN 1 AND 30),
  -- Clínica (V7)
  clinical_note_mode        TEXT NOT NULL DEFAULT 'formal' CHECK (clinical_note_mode IN ('formal', 'simplificado')),
  vital_sys_high            INTEGER NOT NULL DEFAULT 160,
  vital_sys_low             INTEGER NOT NULL DEFAULT 90,
  vital_dia_high            INTEGER NOT NULL DEFAULT 110,
  vital_glucose_high        INTEGER NOT NULL DEFAULT 180,
  vital_glucose_low         INTEGER NOT NULL DEFAULT 70,
  vital_temp_high_tenths    INTEGER NOT NULL DEFAULT 378, -- 37.8 C
  -- RH & Ponto (V5, D11)
  scale_retroactive_days    INTEGER NOT NULL DEFAULT 3 CHECK (scale_retroactive_days BETWEEN 0 AND 31),
  payroll_cutoff_day        INTEGER NOT NULL DEFAULT 20 CHECK (payroll_cutoff_day BETWEEN 1 AND 31),
  attendance_tolerance_min  INTEGER NOT NULL DEFAULT 10 CHECK (attendance_tolerance_min BETWEEN 0 AND 60),
  night_shift_start         TIME NOT NULL DEFAULT '22:00',
  night_shift_end           TIME NOT NULL DEFAULT '07:00',
  overtime_destination      TEXT NOT NULL DEFAULT 'payment' CHECK (overtime_destination IN ('payment', 'hour_bank')),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE facility_holidays (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id  UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  holiday_date DATE NOT NULL,
  name         TEXT NOT NULL,
  scope        TEXT NOT NULL CHECK (scope IN ('nacional', 'municipal', 'lar')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (facility_id, holiday_date)
);

-- Armazenamento único de anexos (StorageAdapter: local / S3 / R2)
CREATE TABLE attachments (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id     UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  storage_driver  TEXT NOT NULL CHECK (storage_driver IN ('local', 's3', 'r2')),
  storage_key     TEXT NOT NULL,
  original_name   TEXT NOT NULL,
  mime_type       TEXT NOT NULL,
  size_bytes      BIGINT NOT NULL CHECK (size_bytes >= 0),
  entity_type     TEXT NOT NULL, -- 'resident', 'staff', 'care_event', 'maintenance', 'supplier_bill', 'payment', 'facility_logo'
  entity_id       UUID,
  uploaded_by     UUID,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_attachments_entity ON attachments (facility_id, entity_type, entity_id);

-- Integrações externas com credenciais cifradas AES-256-GCM (ADR-0005)
CREATE TABLE facility_integrations (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id        UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  category           TEXT NOT NULL CHECK (category IN ('payment_gateway', 'fiscal', 'whatsapp')),
  provider           TEXT NOT NULL, -- ex: 'manual', 'ifthenpay', 'eupago', 'stripe', 'internal_fiscal', 'meta_whatsapp'
  environment        TEXT NOT NULL DEFAULT 'sandbox' CHECK (environment IN ('sandbox', 'production')),
  enabled            BOOLEAN NOT NULL DEFAULT FALSE,
  config_public_json JSONB NOT NULL DEFAULT '{}'::jsonb, -- URLs, entity pública, flags
  secrets_ciphertext BYTEA,                              -- AES-256-GCM ciphertext
  secrets_iv         BYTEA,
  secrets_auth_tag   BYTEA,
  secrets_hint       TEXT,                               -- últimos 4 caracteres para a UI
  last_health_check  TIMESTAMPTZ,
  last_health_status TEXT,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (facility_id, category)
);

-- -----------------------------------------------------------------------------
-- 2. IDENTIDADE, COLABORADORES, RBAC & AUDITORIA
-- -----------------------------------------------------------------------------

CREATE TABLE roles (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  code        TEXT NOT NULL, -- 'admin', 'direcao', 'enfermagem', 'aad', 'rececao', 'financeiro', 'manutencao'
  name        TEXT NOT NULL,
  is_system   BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (facility_id, code)
);

CREATE TABLE role_permissions (
  facility_id UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  role_id     UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission  TEXT NOT NULL, -- ex: 'rh.overtime.approve'
  PRIMARY KEY (facility_id, role_id, permission)
);

CREATE TABLE staff (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id         UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  role_id             UUID NOT NULL REFERENCES roles(id),
  badge_code          TEXT NOT NULL,
  full_name           TEXT NOT NULL,
  tax_id              TEXT,                           -- NIF
  social_security_id  TEXT,                           -- NISS
  phone               TEXT,
  email               TEXT,
  job_title           TEXT,
  contract_type       TEXT,                           -- sem_termo, termo_certo, prestacao
  hired_on            DATE NOT NULL,
  terminated_on       DATE,
  termination_reason  TEXT,
  active              BOOLEAN NOT NULL DEFAULT TRUE,
  default_shift       TEXT CHECK (default_shift IN ('M', 'T', 'N', 'D', 'G')),
  daily_shift_minutes INTEGER NOT NULL DEFAULT 480 CONSTRAINT staff_daily_shift_minutes_check CHECK (daily_shift_minutes BETWEEN 60 AND 1440),
  work_days_mask      TEXT,                           -- ex: '1,2,3,4,5'
  vacation_left       INTEGER NOT NULL DEFAULT 0 CHECK (vacation_left BETWEEN 0 AND 30),
  vacation_previous   INTEGER NOT NULL DEFAULT 0 CHECK (vacation_previous BETWEEN 0 AND 30),
  base_salary_cents   BIGINT CHECK (base_salary_cents IS NULL OR base_salary_cents >= 0), -- D12 opcional
  -- PIN do PDA / Quiosque de Ponto (bloqueio por colaborador — ADR-0006)
  pda_pin_hash        TEXT,
  pda_pin_salt        TEXT,
  pda_pin_fails       INTEGER NOT NULL DEFAULT 0,
  pda_pin_locked_until TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (facility_id, badge_code)
);
CREATE INDEX idx_staff_facility_active ON staff (facility_id, active);

CREATE TABLE staff_logins (
  staff_id        UUID PRIMARY KEY REFERENCES staff(id) ON DELETE CASCADE,
  facility_id     UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  username        TEXT NOT NULL,
  password_hash   TEXT,                               -- NULL até definir senha pelo link
  password_salt   TEXT,
  work_access     BOOLEAN NOT NULL DEFAULT FALSE,
  personal_access BOOLEAN NOT NULL DEFAULT TRUE,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until    TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (facility_id, username)
);

CREATE TABLE staff_sessions (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  staff_id    UUID NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  token_hash  TEXT NOT NULL UNIQUE,
  area        TEXT CHECK (area IN ('work', 'personal', 'pda')),
  expires_at  TIMESTAMPTZ NOT NULL,
  revoked_at  TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_staff_sessions_active ON staff_sessions (facility_id, staff_id) WHERE revoked_at IS NULL;

CREATE TABLE password_links (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  staff_id    UUID NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  token_hash  TEXT NOT NULL UNIQUE,
  purpose     TEXT NOT NULL CHECK (purpose IN ('initial_setup', 'reset')),
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE kiosk_devices (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  device_kind TEXT NOT NULL CHECK (device_kind IN ('pda', 'attendance')),
  label       TEXT NOT NULL,
  token_hash  TEXT NOT NULL UNIQUE,
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'authorized', 'refused', 'revoked')),
  last_seen_at TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE audit_log (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id    UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  actor_staff_id UUID REFERENCES staff(id),
  action         TEXT NOT NULL,
  entity_type    TEXT NOT NULL,
  entity_id      UUID,
  reason         TEXT,
  before_json    JSONB,
  after_json     JSONB,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_audit_facility_time ON audit_log (facility_id, created_at DESC);

-- -----------------------------------------------------------------------------
-- 3. ESPAÇOS, ALOJAMENTO, TIPOS DE UTENTE, PREÇÁRIO & MANUTENÇÃO
-- -----------------------------------------------------------------------------

CREATE TABLE floor_types (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id      UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  name             TEXT NOT NULL, -- ex: 'Alojamento', 'Clínico / Enfermaria', 'Serviço'
  allows_residents BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (facility_id, name)
);

CREATE TABLE floors (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id   UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  floor_type_id UUID NOT NULL REFERENCES floor_types(id),
  code          TEXT NOT NULL, -- ex: 'P0', 'P1', 'ENF'
  name          TEXT NOT NULL,
  sort_order    INTEGER NOT NULL DEFAULT 0,
  UNIQUE (facility_id, code)
);

CREATE TABLE room_types (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id      UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  name             TEXT NOT NULL, -- ex: 'Individual', 'Duplo', 'Suite', 'Serviço'
  default_capacity INTEGER NOT NULL DEFAULT 1 CHECK (default_capacity >= 0),
  UNIQUE (facility_id, name)
);

CREATE TABLE rooms (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id  UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  floor_id     UUID NOT NULL REFERENCES floors(id),
  room_type_id UUID NOT NULL REFERENCES room_types(id),
  code         TEXT NOT NULL, -- ex: '001', '101', 'E01'
  capacity     INTEGER NOT NULL DEFAULT 1 CHECK (capacity >= 0),
  status       TEXT NOT NULL DEFAULT 'disponivel' CHECK (status IN ('disponivel', 'ocupado', 'em_manutencao', 'inativo')),
  notes        TEXT,
  UNIQUE (facility_id, code)
);

CREATE TABLE resident_types (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  name        TEXT NOT NULL, -- ex: 'Autónomo', 'Semi-dependente', 'Dependente Total'
  description TEXT,
  active      BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (facility_id, name)
);

CREATE TABLE pricing_matrix (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id      UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  room_type_id     UUID NOT NULL REFERENCES room_types(id) ON DELETE CASCADE,
  resident_type_id UUID NOT NULL REFERENCES resident_types(id) ON DELETE CASCADE,
  monthly_cents    BIGINT NOT NULL CHECK (monthly_cents >= 0),
  tax_rate_bps     INTEGER NOT NULL DEFAULT 0 CHECK (tax_rate_bps BETWEEN 0 AND 10000),
  exemption_reason TEXT, -- ex: 'M07 - Isento Artigo 9.º do CIVA'
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (facility_id, room_type_id, resident_type_id)
);

CREATE TABLE extra_service_catalog (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id      UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  name             TEXT NOT NULL,
  default_cents    BIGINT NOT NULL CHECK (default_cents >= 0),
  tax_rate_bps         INTEGER NOT NULL DEFAULT 0 CHECK (tax_rate_bps BETWEEN 0 AND 10000),
  exemption_reason     TEXT,
  is_recurring_default BOOLEAN NOT NULL DEFAULT FALSE,
  active               BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (facility_id, name)
);

CREATE TABLE equipment (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id  UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  floor_id     UUID REFERENCES floors(id),
  room_id      UUID REFERENCES rooms(id),
  name         TEXT NOT NULL,
  serial_no    TEXT,
  status       TEXT NOT NULL DEFAULT 'operacional' CHECK (status IN ('operacional', 'avariado', 'em_manutencao', 'desativado')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE maintenance_orders (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id         UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  floor_id            UUID REFERENCES floors(id),
  room_id             UUID REFERENCES rooms(id),
  equipment_id        UUID REFERENCES equipment(id),
  reported_by         UUID NOT NULL REFERENCES staff(id),
  assigned_to         UUID REFERENCES staff(id),
  priority            TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('baixa', 'normal', 'alta', 'urgente')),
  status              TEXT NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta', 'em_curso', 'concluida', 'cancelada')),
  title               TEXT NOT NULL,
  description         TEXT,
  external_cost_cents BIGINT NOT NULL DEFAULT 0 CHECK (external_cost_cents >= 0),
  stock_cost_cents    BIGINT NOT NULL DEFAULT 0 CHECK (stock_cost_cents >= 0),
  opened_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at           TIMESTAMPTZ,
  CHECK (floor_id IS NOT NULL OR room_id IS NOT NULL OR equipment_id IS NOT NULL)
);
CREATE INDEX idx_maintenance_facility_status ON maintenance_orders (facility_id, status);

-- -----------------------------------------------------------------------------
-- 4. UTENTES, FAMILIARES, CLÍNICA & PDA
-- -----------------------------------------------------------------------------

CREATE TABLE residents (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id      UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  room_id          UUID REFERENCES rooms(id),
  resident_type_id UUID REFERENCES resident_types(id),
  title            TEXT,                           -- Sr., Sra., D.
  salutation       TEXT CONSTRAINT residents_salutation_check CHECK (salutation IS NULL OR salutation IN ('Sr.', 'Sra.', 'D.ª')),
  full_name        TEXT NOT NULL,
  birth_date       DATE,
  tax_id           TEXT,                           -- NIF
  health_number    TEXT,                           -- N.º Utente SNS
  id_document      TEXT,                           -- CC / BI
  admitted_on      DATE NOT NULL DEFAULT CURRENT_DATE,
  discharged_on    DATE,
  stay_regime      TEXT NOT NULL DEFAULT 'permanente' CONSTRAINT residents_stay_regime_check CHECK (stay_regime IN ('permanente', 'centro_dia', 'fim_de_semana')),
  status           TEXT NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo', 'internado', 'alta', 'obito')),
  watch_flag       BOOLEAN NOT NULL DEFAULT FALSE,
  notes            TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_residents_facility_status ON residents (facility_id, status);

CREATE TABLE families (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id              UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  resident_id              UUID NOT NULL REFERENCES residents(id) ON DELETE CASCADE,
  title                    TEXT,
  full_name                TEXT NOT NULL,
  relation                 TEXT NOT NULL,
  phone                    TEXT,
  email                    TEXT,
  tax_id                   TEXT,                   -- NIF para faturação
  billing_address          TEXT,
  is_financial_responsible BOOLEAN NOT NULL DEFAULT FALSE,
  report_mode              TEXT NOT NULL DEFAULT 'pedido' CHECK (report_mode IN ('pedido', 'diario', 'semanal')),
  opt_in_presence          BOOLEAN NOT NULL DEFAULT TRUE,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_family_financial_resp
  ON families (facility_id, resident_id) WHERE is_financial_responsible = TRUE;

CREATE TABLE care_events (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id       UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  resident_id       UUID NOT NULL REFERENCES residents(id),
  recorded_by       UUID NOT NULL REFERENCES staff(id),
  source            TEXT NOT NULL CHECK (source IN ('painel', 'pda', 'pda_kiosk', 'enfermaria')),
  kind              TEXT NOT NULL, -- 'higiene', 'refeicao', 'decubito', 'vitais', 'medicacao', 'ocorrencia', 'nota'
  summary           TEXT NOT NULL,
  payload_json      JSONB NOT NULL DEFAULT '{}'::jsonb,
  client_event_uuid UUID, -- idempotência fila offline PDA (ADR-0006)
  occurred_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_care_events_client_uuid
  ON care_events (facility_id, client_event_uuid) WHERE client_event_uuid IS NOT NULL;
CREATE INDEX idx_care_events_facility_time ON care_events (facility_id, occurred_at DESC);

CREATE TABLE alerts (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id    UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  resident_id    UUID REFERENCES residents(id),
  care_event_id  UUID REFERENCES care_events(id),
  level          TEXT NOT NULL CHECK (level IN ('aviso', 'prioridade', 'critico')),
  category       TEXT NOT NULL DEFAULT 'clinico' CHECK (category IN ('clinico', 'stock', 'financeiro', 'operacao')),
  status         TEXT NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto', 'visto', 'resolvido')),
  title          TEXT NOT NULL,
  details        TEXT,
  resolved_by    UUID REFERENCES staff(id),
  resolved_at    TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_alerts_facility_status ON alerts (facility_id, status);

CREATE TABLE meds (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  resident_id UUID NOT NULL REFERENCES residents(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  dose        TEXT NOT NULL,
  due_time    TEXT,
  status      TEXT NOT NULL DEFAULT 'aprazado' CHECK (status IN ('aprazado', 'sos', 'administrado', 'recusado')),
  updated_by  UUID REFERENCES staff(id),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE med_history (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  resident_id UUID NOT NULL REFERENCES residents(id),
  name        TEXT NOT NULL,
  dose        TEXT NOT NULL,
  removed_by  UUID NOT NULL REFERENCES staff(id),
  reason      TEXT,
  removed_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE clinical_notes (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id  UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  resident_id  UUID NOT NULL REFERENCES residents(id),
  author_id    UUID NOT NULL REFERENCES staff(id),
  subjective   TEXT,
  objective    TEXT,
  assessment   TEXT,
  plan         TEXT,
  status       TEXT NOT NULL DEFAULT 'rascunho' CHECK (status IN ('rascunho', 'assinada', 'validada', 'publicada')),
  signed_by    UUID REFERENCES staff(id),
  signed_at    TIMESTAMPTZ,
  validated_by UUID REFERENCES staff(id),
  validated_at TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE clinical_note_addenda (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  note_id     UUID NOT NULL REFERENCES clinical_notes(id) ON DELETE CASCADE,
  author_id   UUID NOT NULL REFERENCES staff(id),
  body        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE handovers (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  shift_date  DATE NOT NULL,
  shift_code  TEXT NOT NULL CHECK (shift_code IN ('M', 'T', 'N')),
  body        TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'rascunho' CHECK (status IN ('rascunho', 'aprovado')),
  approved_by UUID REFERENCES staff(id),
  approved_at TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (facility_id, shift_date, shift_code)
);

-- -----------------------------------------------------------------------------
-- 5. RECEÇÃO, VISITAS, PORTARIA & WHATSAPP (QUEUE-FIRST)
-- -----------------------------------------------------------------------------

CREATE TABLE visits (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  resident_id UUID NOT NULL REFERENCES residents(id),
  family_id   UUID REFERENCES families(id),
  visitor_name TEXT NOT NULL,
  kind        TEXT NOT NULL DEFAULT 'visita' CHECK (kind IN ('visita', 'saida', 'walk_in')),
  scheduled_at TIMESTAMPTZ NOT NULL,
  status      TEXT NOT NULL DEFAULT 'pedido'
              CHECK (status IN ('pedido', 'aprovado', 'recusado', 'entrou', 'saiu', 'cancelado')),
  notes       TEXT,
  decided_by  UUID REFERENCES staff(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_visits_facility_status ON visits (facility_id, status, scheduled_at);

CREATE TABLE gate_passes (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  pass_day    DATE NOT NULL DEFAULT CURRENT_DATE,
  person_kind TEXT NOT NULL CHECK (person_kind IN ('staff', 'resident', 'family', 'visitor')),
  person_id   UUID,
  person_name TEXT NOT NULL,
  visit_id    UUID REFERENCES visits(id),
  opened_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at   TIMESTAMPTZ,
  note        TEXT,
  recorded_by UUID NOT NULL REFERENCES staff(id)
);
CREATE INDEX idx_gate_passes_day ON gate_passes (facility_id, pass_day DESC);

CREATE TABLE family_messages (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  family_id   UUID NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  direction   TEXT NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  channel     TEXT NOT NULL DEFAULT 'canal' CHECK (channel IN ('canal', 'whatsapp')),
  body        TEXT NOT NULL,
  sent_by     UUID REFERENCES staff(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE webhook_inbound_queue (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id   UUID REFERENCES facilities(id),
  provider      TEXT NOT NULL, -- 'meta_whatsapp', 'ifthenpay', 'stripe', etc.
  external_id   TEXT NOT NULL, -- wamid ou event_id para deduplicação
  payload_json  JSONB NOT NULL,
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'done', 'failed')),
  attempts      INTEGER NOT NULL DEFAULT 0,
  last_error    TEXT,
  received_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed_at  TIMESTAMPTZ,
  UNIQUE (provider, external_id)
);

CREATE TABLE whatsapp_outbox (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id  UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  phone_to     TEXT NOT NULL,
  context_kind TEXT NOT NULL, -- 'visit', 'report', 'vacation', 'swap', 'invoice', 'password_link'
  body         TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'failed')),
  attempts     INTEGER NOT NULL DEFAULT 0,
  last_error   TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at      TIMESTAMPTZ
);

-- -----------------------------------------------------------------------------
-- 6. RH: ESCALA, REVISÕES, FÉRIAS, TROCAS, PONTO, EXTRAS & FECHO MENSAL
-- -----------------------------------------------------------------------------

CREATE TABLE scale_months (
  facility_id  UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  year         INTEGER NOT NULL,
  month        INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
  status       TEXT NOT NULL DEFAULT 'rascunho' CHECK (status IN ('rascunho', 'publicado')),
  published_by UUID REFERENCES staff(id),
  published_at TIMESTAMPTZ,
  PRIMARY KEY (facility_id, year, month)
);

CREATE TABLE scale_cells (
  facility_id  UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  staff_id     UUID NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  work_date    DATE NOT NULL,
  cell_code    TEXT NOT NULL CHECK (cell_code IN ('M', 'T', 'N', 'D', 'G', 'DSR', 'DSC', 'FER', 'AUS')),
  is_rectified BOOLEAN NOT NULL DEFAULT FALSE,
  updated_by   UUID REFERENCES staff(id),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (facility_id, staff_id, work_date)
);

CREATE TABLE scale_revisions (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id   UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  staff_id      UUID NOT NULL REFERENCES staff(id),
  work_date     DATE NOT NULL,
  previous_code TEXT,
  new_code      TEXT NOT NULL,
  reason        TEXT NOT NULL,
  changed_by    UUID NOT NULL REFERENCES staff(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE vacation_requests (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id    UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  staff_id       UUID NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  starts_on      DATE NOT NULL,
  ends_on        DATE NOT NULL,
  business_days  INTEGER NOT NULL CHECK (business_days BETWEEN 1 AND 30),
  deducted_prev  INTEGER NOT NULL DEFAULT 0, -- dias descontados de vacation_previous
  deducted_curr  INTEGER NOT NULL DEFAULT 0, -- dias descontados de vacation_left
  status         TEXT NOT NULL DEFAULT 'pedido' CHECK (status IN ('pedido', 'aprovado', 'recusado', 'cancelado')),
  decided_by     UUID REFERENCES staff(id),
  decided_at     TIMESTAMPTZ,
  decision_note  TEXT,
  notice_closed  BOOLEAN NOT NULL DEFAULT FALSE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (ends_on >= starts_on)
);

CREATE TABLE shift_swaps (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id  UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  proposer_id  UUID NOT NULL REFERENCES staff(id),
  colleague_id UUID NOT NULL REFERENCES staff(id),
  work_date    DATE NOT NULL,
  status       TEXT NOT NULL DEFAULT 'proposta' CHECK (status IN ('proposta', 'aceite', 'recusada', 'confirmada')),
  confirmed_by UUID REFERENCES staff(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (proposer_id <> colleague_id)
);

CREATE TABLE staff_absences (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id   UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  staff_id      UUID NOT NULL REFERENCES staff(id),
  starts_on     DATE NOT NULL,
  ends_on       DATE NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('baixa_medica', 'falta_justificada', 'falta_injustificada', 'licenca')),
  status        TEXT NOT NULL DEFAULT 'aprovada' CONSTRAINT staff_absences_status_check CHECK (status IN ('pendente', 'aprovada', 'recusada')),
  attachment_id UUID REFERENCES attachments(id),
  notes         TEXT,
  recorded_by   UUID NOT NULL REFERENCES staff(id),
  decided_by    UUID REFERENCES staff(id),
  decided_at    TIMESTAMPTZ,
  decision_note TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (ends_on >= starts_on)
);

CREATE TABLE attendance_records (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id        UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  staff_id           UUID NOT NULL REFERENCES staff(id),
  work_date          DATE NOT NULL,
  clock_in           TIMESTAMPTZ NOT NULL,
  clock_out          TIMESTAMPTZ,
  break_minutes      INTEGER NOT NULL DEFAULT 0 CHECK (break_minutes >= 0),
  source             TEXT NOT NULL CONSTRAINT attendance_records_source_check CHECK (source IN ('ponto_kiosk', 'portaria', 'enfermaria', 'manual')),
  original_clock_in  TIMESTAMPTZ, -- preservado quando há retificação manual
  original_clock_out TIMESTAMPTZ,
  edit_reason        TEXT,
  edited_by          UUID REFERENCES staff(id),
  approval_status    TEXT NOT NULL DEFAULT 'aprovado' CHECK (approval_status IN ('aprovado', 'pendente_rh', 'rejeitado')),
  reviewed_by        UUID REFERENCES staff(id),
  reviewed_at        TIMESTAMPTZ,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_attendance_staff_date ON attendance_records (facility_id, staff_id, work_date);

CREATE TABLE overtime_requests (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id       UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  staff_id          UUID NOT NULL REFERENCES staff(id),
  attendance_id     UUID REFERENCES attendance_records(id),
  work_date         DATE NOT NULL,
  detected_minutes  INTEGER NOT NULL CHECK (detected_minutes > 0),
  approved_minutes  INTEGER CHECK (approved_minutes IS NULL OR approved_minutes >= 0),
  status            TEXT NOT NULL DEFAULT 'pendente_aprovacao'
                    CHECK (status IN ('pendente_aprovacao', 'aprovada', 'aprovada_parcial', 'rejeitada')),
  destination       TEXT NOT NULL DEFAULT 'payment' CHECK (destination IN ('payment', 'hour_bank')),
  decided_by        UUID REFERENCES staff(id),
  decided_at        TIMESTAMPTZ,
  decision_reason   TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_overtime_pending ON overtime_requests (facility_id, status, work_date);

CREATE TABLE timesheet_closings (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id  UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  ref_year     INTEGER NOT NULL,
  ref_month    INTEGER NOT NULL CHECK (ref_month BETWEEN 1 AND 12),
  period_start DATE NOT NULL, -- ex: 2026-11-21
  period_end   DATE NOT NULL, -- ex: 2026-12-20
  status       TEXT NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto', 'em_revisao', 'fechado')),
  closed_by    UUID REFERENCES staff(id),
  closed_at    TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (facility_id, ref_year, ref_month),
  CHECK (period_end >= period_start)
);

CREATE TABLE timesheet_closing_lines (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id              UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  closing_id               UUID NOT NULL REFERENCES timesheet_closings(id) ON DELETE CASCADE,
  staff_id                 UUID NOT NULL REFERENCES staff(id),
  days_worked              INTEGER NOT NULL DEFAULT 0,
  normal_minutes           INTEGER NOT NULL DEFAULT 0,
  night_minutes            INTEGER NOT NULL DEFAULT 0,
  sunday_holiday_minutes   INTEGER NOT NULL DEFAULT 0,
  approved_overtime_min    INTEGER NOT NULL DEFAULT 0,
  vacation_days            INTEGER NOT NULL DEFAULT 0,
  justified_absence_days   INTEGER NOT NULL DEFAULT 0,
  unjustified_absence_days INTEGER NOT NULL DEFAULT 0,
  estimated_cost_cents     BIGINT,
  UNIQUE (closing_id, staff_id)
);

-- Acertos retroativos para períodos já fechados (ADR-0004 / ADR-0007)
CREATE TABLE timesheet_adjustments (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id       UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  target_closing_id UUID NOT NULL REFERENCES timesheet_closings(id),
  staff_id          UUID NOT NULL REFERENCES staff(id),
  original_date     DATE NOT NULL,
  delta_minutes     INTEGER NOT NULL DEFAULT 0,
  kind              TEXT NOT NULL, -- 'normal', 'noturno', 'extra', 'feriado', 'falta'
  reason            TEXT NOT NULL,
  created_by        UUID NOT NULL REFERENCES staff(id),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- -----------------------------------------------------------------------------
-- 7. FINANCEIRO: MODELOS, CONTRATOS, FATURAÇÃO, INSUMOS & COMPRAS
-- -----------------------------------------------------------------------------

CREATE TABLE contract_templates (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id            UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  name                   TEXT NOT NULL,
  billing_timing         TEXT NOT NULL DEFAULT 'antecipada' CHECK (billing_timing IN ('antecipada', 'vencida')),
  extras_billing_mode    TEXT NOT NULL DEFAULT 'mes_seguinte' CHECK (extras_billing_mode IN ('mes_seguinte', 'fatura_separada')),
  mid_month_rule         TEXT NOT NULL DEFAULT 'pro_rata_diario' CHECK (mid_month_rule IN ('pro_rata_diario', 'quinzenal', 'mes_inteiro')),
  default_due_day        INTEGER NOT NULL DEFAULT 8 CHECK (default_due_day BETWEEN 1 AND 28),
  default_tax_rate_bps   INTEGER NOT NULL DEFAULT 0 CHECK (default_tax_rate_bps BETWEEN 0 AND 10000),
  default_exemption_code TEXT,
  active                 BOOLEAN NOT NULL DEFAULT TRUE,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (facility_id, name)
);

CREATE TABLE resident_contracts (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id            UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  resident_id            UUID NOT NULL REFERENCES residents(id),
  template_id            UUID REFERENCES contract_templates(id),
  financial_family_id    UUID NOT NULL REFERENCES families(id),
  starts_on              DATE NOT NULL,
  ends_on                DATE,
  monthly_cents          BIGINT NOT NULL CHECK (monthly_cents >= 0),
  is_manual_override     BOOLEAN NOT NULL DEFAULT FALSE,
  override_reason        TEXT,
  billing_timing         TEXT NOT NULL CHECK (billing_timing IN ('antecipada', 'vencida')),
  extras_billing_mode    TEXT NOT NULL CHECK (extras_billing_mode IN ('mes_seguinte', 'fatura_separada')),
  mid_month_rule         TEXT NOT NULL CHECK (mid_month_rule IN ('pro_rata_diario', 'quinzenal', 'mes_inteiro')),
  due_day                INTEGER NOT NULL CHECK (due_day BETWEEN 1 AND 28),
  tax_rate_bps           INTEGER NOT NULL DEFAULT 0,
  exemption_reason       TEXT,
  contract_attachment_id UUID REFERENCES attachments(id),
  status                 TEXT NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo', 'suspenso', 'encerrado')),
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_contracts_facility_status ON resident_contracts (facility_id, status);

CREATE TABLE invoices (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id         UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  contract_id         UUID REFERENCES resident_contracts(id),
  resident_id         UUID NOT NULL REFERENCES residents(id),
  financial_family_id UUID NOT NULL REFERENCES families(id),
  doc_type            TEXT NOT NULL DEFAULT 'fatura' CHECK (doc_type IN ('fatura', 'nota_credito')),
  original_invoice_id UUID REFERENCES invoices(id), -- preenchido em nota_credito
  series              TEXT NOT NULL,
  seq_number          INTEGER NOT NULL,
  ref_year            INTEGER NOT NULL,
  ref_month           INTEGER NOT NULL CHECK (ref_month BETWEEN 1 AND 12),
  issued_on           DATE,
  due_on              DATE NOT NULL,
  subtotal_cents      BIGINT NOT NULL DEFAULT 0,
  tax_cents           BIGINT NOT NULL DEFAULT 0,
  total_cents         BIGINT NOT NULL DEFAULT 0,
  paid_cents          BIGINT NOT NULL DEFAULT 0,
  status              TEXT NOT NULL DEFAULT 'rascunho'
                      CHECK (status IN ('rascunho', 'emitida', 'paga_parcial', 'paga', 'em_atraso', 'anulada')),
  fiscal_external_id  TEXT, -- reservado para FiscalAdapter AT/SAF-T
  payment_ref_json    JSONB NOT NULL DEFAULT '{}'::jsonb, -- dados MB/MBWay do PaymentGatewayAdapter
  last_notified_at    TIMESTAMPTZ,
  created_by          UUID REFERENCES staff(id),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (facility_id, series, ref_year, seq_number)
);
CREATE INDEX idx_invoices_facility_status ON invoices (facility_id, status, due_on);

CREATE TABLE invoice_lines (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id      UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  invoice_id       UUID NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  line_kind        TEXT NOT NULL CHECK (line_kind IN ('mensalidade', 'extra', 'acerto')),
  description      TEXT NOT NULL,
  quantity         NUMERIC(10,3) NOT NULL DEFAULT 1,
  unit_cents       BIGINT NOT NULL,
  tax_rate_bps     INTEGER NOT NULL DEFAULT 0,
  exemption_reason TEXT,
  total_cents      BIGINT NOT NULL
);

CREATE TABLE resident_charges (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id      UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  resident_id      UUID NOT NULL REFERENCES residents(id),
  catalog_item_id  UUID REFERENCES extra_service_catalog(id),
  charge_date      DATE NOT NULL DEFAULT CURRENT_DATE,
  description      TEXT NOT NULL,
  quantity         NUMERIC(10,3) NOT NULL DEFAULT 1,
  unit_cents       BIGINT NOT NULL CHECK (unit_cents >= 0),
  tax_rate_bps     INTEGER NOT NULL DEFAULT 0,
  exemption_reason TEXT,
  total_cents      BIGINT NOT NULL CHECK (total_cents >= 0),
  status           TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'faturado', 'cancelado')),
  invoice_line_id  UUID REFERENCES invoice_lines(id),
  created_by       UUID NOT NULL REFERENCES staff(id),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE resident_recurring_charges (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id      UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  resident_id      UUID NOT NULL REFERENCES residents(id),
  catalog_item_id  UUID REFERENCES extra_service_catalog(id),
  description      TEXT NOT NULL,
  quantity         NUMERIC(10,3) NOT NULL DEFAULT 1 CHECK (quantity > 0),
  unit_cents       BIGINT NOT NULL CHECK (unit_cents >= 0),
  tax_rate_bps     INTEGER NOT NULL DEFAULT 0 CHECK (tax_rate_bps BETWEEN 0 AND 10000),
  exemption_reason TEXT,
  starts_on        DATE NOT NULL,
  ends_on          DATE,
  active           BOOLEAN NOT NULL DEFAULT TRUE,
  created_by       UUID NOT NULL REFERENCES staff(id),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (ends_on IS NULL OR ends_on >= starts_on)
);
CREATE INDEX idx_resident_recurring_active ON resident_recurring_charges (facility_id, resident_id, active);

CREATE TABLE payments (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id         UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  invoice_id          UUID NOT NULL REFERENCES invoices(id),
  amount_cents        BIGINT NOT NULL CHECK (amount_cents > 0),
  method              TEXT NOT NULL CHECK (method IN ('transferencia', 'mbway', 'multibanco', 'numerario', 'debito_direto', 'cartao')),
  paid_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  gateway_external_id TEXT,
  proof_attachment_id UUID REFERENCES attachments(id),
  recorded_by         UUID REFERENCES staff(id),
  notes               TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Fornecedores, Insumos, Stock Geral & Compras em 2 Etapas (D8, D9)

CREATE TABLE suppliers (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  tax_id      TEXT,
  phone       TEXT,
  email       TEXT,
  category    TEXT, -- 'clinico', 'higiene', 'limpeza', 'alimentacao', 'manutencao', 'servicos'
  active      BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE supply_items (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id         UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  sku                 TEXT,
  name                TEXT NOT NULL,
  category            TEXT NOT NULL CHECK (category IN ('clinico', 'higiene', 'limpeza', 'alimentacao', 'manutencao', 'outros')),
  unit                TEXT NOT NULL DEFAULT 'un', -- 'un', 'cx', 'l', 'kg', 'pct'
  current_qty         NUMERIC(12,3) NOT NULL DEFAULT 0,
  min_qty             NUMERIC(12,3) NOT NULL DEFAULT 0,
  avg_unit_cost_cents BIGINT NOT NULL DEFAULT 0 CHECK (avg_unit_cost_cents >= 0),
  usage_scope         TEXT NOT NULL DEFAULT 'interno' CONSTRAINT supply_items_usage_scope_check CHECK (usage_scope IN ('interno', 'utente', 'misto')),
  default_charge_cents BIGINT CONSTRAINT supply_items_default_charge_cents_check CHECK (default_charge_cents IS NULL OR default_charge_cents >= 0),
  active              BOOLEAN NOT NULL DEFAULT TRUE,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (facility_id, name)
);

CREATE TABLE purchase_requests (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id           UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  supplier_id           UUID REFERENCES suppliers(id),
  requested_by          UUID NOT NULL REFERENCES staff(id),
  estimated_total_cents BIGINT NOT NULL DEFAULT 0 CHECK (estimated_total_cents >= 0),
  quote_attachment_id   UUID REFERENCES attachments(id),
  status                TEXT NOT NULL DEFAULT 'rascunho'
                        CHECK (status IN ('rascunho', 'pendente_aprovacao', 'aprovado', 'rejeitado', 'faturado', 'cancelado')),
  approved_by           UUID REFERENCES staff(id),
  approved_at           TIMESTAMPTZ,
  decision_note         TEXT,
  notes                 TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE purchase_request_items (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id         UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  purchase_request_id UUID NOT NULL REFERENCES purchase_requests(id) ON DELETE CASCADE,
  supply_item_id      UUID REFERENCES supply_items(id),
  description         TEXT NOT NULL,
  quantity            NUMERIC(12,3) NOT NULL CHECK (quantity > 0),
  est_unit_cents      BIGINT NOT NULL CHECK (est_unit_cents >= 0)
);

CREATE TABLE supplier_bills (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id           UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  supplier_id           UUID NOT NULL REFERENCES suppliers(id),
  purchase_request_id   UUID REFERENCES purchase_requests(id),
  maintenance_order_id  UUID REFERENCES maintenance_orders(id),
  category              TEXT NOT NULL, -- 'insumos', 'manutencao', 'energia', 'agua', 'servicos', 'outros'
  invoice_number        TEXT NOT NULL,
  issued_on             DATE NOT NULL,
  due_on                DATE NOT NULL,
  total_cents           BIGINT NOT NULL CHECK (total_cents >= 0),
  paid_cents            BIGINT NOT NULL DEFAULT 0 CHECK (paid_cents >= 0),
  status                TEXT NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta', 'paga_parcial', 'paga', 'atrasada', 'anulada')),
  bill_attachment_id    UUID REFERENCES attachments(id),
  recorded_by           UUID NOT NULL REFERENCES staff(id),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_supplier_bills_due ON supplier_bills (facility_id, status, due_on);

CREATE TABLE stock_movements (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id          UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  supply_item_id       UUID NOT NULL REFERENCES supply_items(id),
  movement_type        TEXT NOT NULL CONSTRAINT stock_movements_movement_type_check
                       CHECK (movement_type IN ('entrada_compra', 'saida_operacao', 'saida_manutencao', 'saida_utente', 'ajuste_inventario')),
  quantity_delta       NUMERIC(12,3) NOT NULL, -- positivo entrada, negativo saída
  unit_cost_cents      BIGINT NOT NULL DEFAULT 0 CHECK (unit_cost_cents >= 0),
  supplier_bill_id     UUID REFERENCES supplier_bills(id),
  maintenance_order_id UUID REFERENCES maintenance_orders(id),
  floor_id             UUID REFERENCES floors(id),
  resident_id          UUID REFERENCES residents(id),
  reason               TEXT,
  recorded_by          UUID NOT NULL REFERENCES staff(id),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_stock_movements_item ON stock_movements (facility_id, supply_item_id, created_at DESC);

CREATE TABLE resident_inventory (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id  UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  resident_id  UUID NOT NULL REFERENCES residents(id),
  item_name    TEXT NOT NULL,
  item_kind    TEXT NOT NULL CHECK (item_kind IN ('medicacao', 'higiene', 'outros')),
  ownership    TEXT NOT NULL CHECK (ownership IN ('familia', 'farmacia_utente', 'farmacia_lar')),
  unit         TEXT NOT NULL DEFAULT 'un',
  current_qty  NUMERIC(12,3) NOT NULL DEFAULT 0,
  min_qty      NUMERIC(12,3) NOT NULL DEFAULT 0,
  expiry_date  DATE,
  notes        TEXT,
  active       BOOLEAN NOT NULL DEFAULT TRUE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_resident_inventory_facility_resident
  ON resident_inventory (facility_id, resident_id);

CREATE TABLE resident_inventory_movements (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id            UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  resident_inventory_id  UUID NOT NULL REFERENCES resident_inventory(id),
  movement_type          TEXT NOT NULL CHECK (movement_type IN ('entrada_familia', 'entrada_farmacia', 'consumo_utente', 'ajuste')),
  quantity_delta         NUMERIC(12,3) NOT NULL,
  billing_mode           TEXT NOT NULL CHECK (billing_mode IN ('sem_cobranca', 'reembolso_utente', 'fatura_lar')),
  unit_cost_cents        BIGINT NOT NULL DEFAULT 0 CHECK (unit_cost_cents >= 0),
  supplier_bill_id       UUID REFERENCES supplier_bills(id),
  resident_charge_id     UUID REFERENCES resident_charges(id),
  attachment_id          UUID REFERENCES attachments(id),
  reason                 TEXT,
  recorded_by            UUID NOT NULL REFERENCES staff(id),
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_resident_inventory_movements_item
  ON resident_inventory_movements (facility_id, resident_inventory_id, created_at DESC);

-- ============================================================================
-- 8. Tickets internos e coordenação multi-setor
-- ============================================================================

CREATE TABLE ticket_templates (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id     UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  code            TEXT NOT NULL,
  name            TEXT NOT NULL,
  description     TEXT NOT NULL DEFAULT '',
  default_sectors JSONB NOT NULL DEFAULT '[]'::jsonb,
  default_order   INTEGER NOT NULL DEFAULT 100,
  is_avaria       BOOLEAN NOT NULL DEFAULT FALSE,
  active          BOOLEAN NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (facility_id, code)
);

CREATE TABLE tickets (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id          UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  code                 TEXT NOT NULL,
  template_id          UUID REFERENCES ticket_templates(id) ON DELETE SET NULL,
  title                TEXT NOT NULL,
  description          TEXT NOT NULL DEFAULT '',
  status               TEXT NOT NULL DEFAULT 'aberto'
                       CHECK (status IN ('aberto', 'em_curso', 'aguardando_info', 'aguardando_confirmacao', 'concluido', 'cancelado')),
  closure_mode         TEXT NOT NULL CHECK (closure_mode IN ('internal', 'requester_confirmation')),
  source               TEXT NOT NULL DEFAULT 'panel' CHECK (source IN ('panel', 'pda', 'system')),
  resident_id          UUID REFERENCES residents(id) ON DELETE SET NULL,
  resident_safe_label  TEXT,
  room_code            TEXT,
  maintenance_order_id UUID REFERENCES maintenance_orders(id) ON DELETE SET NULL,
  requester_staff_id   UUID NOT NULL REFERENCES staff(id),
  requester_sector     TEXT,
  closed_by            UUID REFERENCES staff(id),
  closed_at            TIMESTAMPTZ,
  cancel_reason        TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (facility_id, code)
);
CREATE INDEX idx_tickets_facility_status_created
  ON tickets (facility_id, status, created_at DESC);
CREATE INDEX idx_tickets_facility_template_created
  ON tickets (facility_id, template_id, created_at DESC);

CREATE TABLE ticket_subtasks (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id         UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  ticket_id           UUID NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  sector              TEXT NOT NULL CHECK (sector IN ('rececao', 'financeiro', 'manutencao', 'enfermagem', 'cuidados', 'direcao')),
  title               TEXT NOT NULL,
  sector_instructions TEXT NOT NULL DEFAULT '',
  required            BOOLEAN NOT NULL DEFAULT TRUE,
  status              TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'em_curso', 'concluida')),
  completed_by        UUID REFERENCES staff(id),
  completed_at        TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_ticket_subtasks_facility_sector_status
  ON ticket_subtasks (facility_id, sector, status);

CREATE TABLE ticket_comments (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id     UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  ticket_id       UUID NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  subtask_id      UUID REFERENCES ticket_subtasks(id) ON DELETE CASCADE,
  visibility      TEXT NOT NULL DEFAULT 'general' CHECK (visibility IN ('general', 'sector_only')),
  sector          TEXT CHECK (sector IS NULL OR sector IN ('rececao', 'financeiro', 'manutencao', 'enfermagem', 'cuidados', 'direcao')),
  author_staff_id UUID NOT NULL REFERENCES staff(id),
  body            TEXT NOT NULL,
  kind            TEXT NOT NULL DEFAULT 'comment' CHECK (kind IN ('comment', 'reopen', 'info_request', 'system')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_ticket_comments_facility_ticket
  ON ticket_comments (facility_id, ticket_id, created_at ASC);
