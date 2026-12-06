-- ADR-0008: stock de utentes, farmácia e baixas. Só ALTER e CREATE. Idempotente.

ALTER TABLE supply_items
  ADD COLUMN IF NOT EXISTS usage_scope TEXT NOT NULL DEFAULT 'interno';

ALTER TABLE supply_items
  ADD COLUMN IF NOT EXISTS default_charge_cents BIGINT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'supply_items_usage_scope_check') THEN
    ALTER TABLE supply_items
      ADD CONSTRAINT supply_items_usage_scope_check
      CHECK (usage_scope IN ('interno', 'utente', 'misto'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'supply_items_default_charge_cents_check') THEN
    ALTER TABLE supply_items
      ADD CONSTRAINT supply_items_default_charge_cents_check
      CHECK (default_charge_cents IS NULL OR default_charge_cents >= 0);
  END IF;
END $$;

ALTER TABLE stock_movements
  ADD COLUMN IF NOT EXISTS resident_id UUID REFERENCES residents(id);

ALTER TABLE stock_movements DROP CONSTRAINT IF EXISTS stock_movements_movement_type_check;
ALTER TABLE stock_movements
  ADD CONSTRAINT stock_movements_movement_type_check
  CHECK (movement_type IN ('entrada_compra', 'saida_operacao', 'saida_manutencao', 'saida_utente', 'ajuste_inventario'));

CREATE TABLE IF NOT EXISTS resident_inventory (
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

CREATE INDEX IF NOT EXISTS idx_resident_inventory_facility_resident
  ON resident_inventory (facility_id, resident_id);

CREATE TABLE IF NOT EXISTS resident_inventory_movements (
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

CREATE INDEX IF NOT EXISTS idx_resident_inventory_movements_item
  ON resident_inventory_movements (facility_id, resident_inventory_id, created_at DESC);

ALTER TABLE staff_absences
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'aprovada';

ALTER TABLE staff_absences
  ADD COLUMN IF NOT EXISTS decided_by UUID REFERENCES staff(id);

ALTER TABLE staff_absences
  ADD COLUMN IF NOT EXISTS decided_at TIMESTAMPTZ;

ALTER TABLE staff_absences
  ADD COLUMN IF NOT EXISTS decision_note TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_absences_status_check') THEN
    ALTER TABLE staff_absences
      ADD CONSTRAINT staff_absences_status_check
      CHECK (status IN ('pendente', 'aprovada', 'recusada'));
  END IF;
END $$;

ALTER TABLE attendance_records DROP CONSTRAINT IF EXISTS attendance_records_source_check;
ALTER TABLE attendance_records
  ADD CONSTRAINT attendance_records_source_check
  CHECK (source IN ('ponto_kiosk', 'portaria', 'enfermaria', 'manual'));
