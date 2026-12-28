-- Fecho de contabilidade por cliente para faturação externa.
-- Não apaga faturas/pagamentos antigos: o G.E.R.A.S. prepara, fecha e exporta;
-- a emissão fiscal passa a ser feita fora da plataforma.
CREATE TABLE IF NOT EXISTS accounting_closings (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id           UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  resident_id           UUID NOT NULL REFERENCES residents(id),
  financial_family_id   UUID NOT NULL REFERENCES families(id),
  contract_id           UUID REFERENCES resident_contracts(id),
  ref_year              INTEGER NOT NULL,
  ref_month             INTEGER NOT NULL CHECK (ref_month BETWEEN 1 AND 12),
  status                TEXT NOT NULL DEFAULT 'em_revisao'
                        CHECK (status IN ('em_revisao', 'fechado', 'exportado')),
  due_on                DATE NOT NULL,
  subtotal_cents        BIGINT NOT NULL DEFAULT 0 CHECK (subtotal_cents >= 0),
  tax_cents             BIGINT NOT NULL DEFAULT 0 CHECK (tax_cents >= 0),
  total_cents           BIGINT NOT NULL DEFAULT 0 CHECK (total_cents >= 0),
  paid_cents            BIGINT NOT NULL DEFAULT 0 CHECK (paid_cents >= 0),
  closed_by             UUID REFERENCES staff(id),
  closed_at             TIMESTAMPTZ,
  exported_by           UUID REFERENCES staff(id),
  exported_at           TIMESTAMPTZ,
  export_batch_id       UUID,
  reopened_count        INTEGER NOT NULL DEFAULT 0 CHECK (reopened_count >= 0),
  last_reopened_by      UUID REFERENCES staff(id),
  last_reopened_at      TIMESTAMPTZ,
  last_reopen_reason    TEXT,
  created_by            UUID REFERENCES staff(id),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (facility_id, resident_id, ref_year, ref_month)
);
CREATE INDEX IF NOT EXISTS idx_accounting_closings_facility_period
  ON accounting_closings (facility_id, ref_year DESC, ref_month DESC, status);

CREATE TABLE IF NOT EXISTS accounting_closing_lines (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id           UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  closing_id            UUID NOT NULL REFERENCES accounting_closings(id) ON DELETE CASCADE,
  line_kind             TEXT NOT NULL CHECK (line_kind IN ('mensalidade', 'recorrente', 'extra', 'acerto')),
  source_type           TEXT NOT NULL CHECK (source_type IN ('contrato', 'recorrente', 'extra', 'manual')),
  source_id             UUID,
  description           TEXT NOT NULL,
  quantity              NUMERIC(10,3) NOT NULL DEFAULT 1 CHECK (quantity > 0),
  unit_cents            BIGINT NOT NULL CHECK (unit_cents >= 0),
  tax_rate_bps          INTEGER NOT NULL DEFAULT 0 CHECK (tax_rate_bps BETWEEN 0 AND 10000),
  exemption_reason      TEXT,
  net_cents             BIGINT NOT NULL CHECK (net_cents >= 0),
  tax_cents             BIGINT NOT NULL DEFAULT 0 CHECK (tax_cents >= 0),
  total_cents           BIGINT NOT NULL CHECK (total_cents >= 0),
  charge_date           DATE,
  status                TEXT NOT NULL DEFAULT 'ativa' CHECK (status IN ('ativa', 'substituida')),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_accounting_closing_lines_closing
  ON accounting_closing_lines (facility_id, closing_id, status);

ALTER TABLE resident_charges
  ADD COLUMN IF NOT EXISTS accounting_closing_line_id UUID REFERENCES accounting_closing_lines(id);

-- Expandir estados sem apagar dados antigos.
ALTER TABLE resident_charges DROP CONSTRAINT IF EXISTS resident_charges_status_check;
ALTER TABLE resident_charges
  ADD CONSTRAINT resident_charges_status_check
  CHECK (status IN ('pendente', 'faturado', 'fechado', 'cancelado'));

ALTER TABLE payments
  ADD COLUMN IF NOT EXISTS accounting_closing_id UUID REFERENCES accounting_closings(id);
ALTER TABLE payments ALTER COLUMN invoice_id DROP NOT NULL;
ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_one_target_check;
ALTER TABLE payments
  ADD CONSTRAINT payments_one_target_check
  CHECK ((invoice_id IS NOT NULL) <> (accounting_closing_id IS NOT NULL));
CREATE INDEX IF NOT EXISTS idx_payments_accounting_closing
  ON payments (facility_id, accounting_closing_id);
