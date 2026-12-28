-- Ticket de coordenação ligado à troca de turno aceite (RH + direção técnica,
-- e cuidados quando a direção autoriza o perfil das cuidadoras responsáveis).
ALTER TABLE shift_swaps
  ADD COLUMN IF NOT EXISTS ticket_id UUID REFERENCES tickets(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_shift_swaps_ticket
  ON shift_swaps (ticket_id) WHERE ticket_id IS NOT NULL;
