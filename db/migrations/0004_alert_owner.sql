-- Alertas clínicos passam a ter dono explícito quando alguém os assume.
-- Não apaga nem reescreve alertas existentes: ficam sem dono até serem assumidos/resolvidos.
ALTER TABLE alerts ADD COLUMN IF NOT EXISTS assigned_to UUID REFERENCES staff(id);
ALTER TABLE alerts ADD COLUMN IF NOT EXISTS assigned_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_alerts_facility_assigned ON alerts (facility_id, assigned_to, status);
