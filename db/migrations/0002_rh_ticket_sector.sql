-- Adiciona o setor 'rh' nos tickets e sub-tarefas.
ALTER TABLE ticket_subtasks
  DROP CONSTRAINT IF EXISTS ticket_subtasks_sector_check,
  ADD CONSTRAINT ticket_subtasks_sector_check
    CHECK (sector IN ('rececao', 'financeiro', 'manutencao', 'enfermagem', 'cuidados', 'direcao', 'rh'));

ALTER TABLE ticket_comments
  DROP CONSTRAINT IF EXISTS ticket_comments_sector_check,
  ADD CONSTRAINT ticket_comments_sector_check
    CHECK (sector IS NULL OR sector IN ('rececao', 'financeiro', 'manutencao', 'enfermagem', 'cuidados', 'direcao', 'rh'));
