# MODULE.md — Contrato Local do Módulo Utentes & Clínica

> Id `mod_clinica`. Rota prevista `/clinica`. Nesta fase não há rota registada nem função exportada.

## 1. Responsabilidade
Utentes, familiares, medicação, vitais, notas SOAP, alertas e passagem de turno. Não fatura nem gere a escala.

## 2. ADRs que Governam este Módulo
- `ADR-0001`
- `ADR-0002`
- `ADR-0003`

## 3. Tabelas Próprias (Escrita exclusiva deste módulo)
- `residents`
- `families`
- `care_events`
- `alerts`
- `meds`
- `med_history`
- `clinical_notes`
- `clinical_note_addenda`
- `handovers`

## 4. Contrato Público (`service.ts`)
Nenhuma função exportada nesta fase.

## 5. Dependências de Outros Módulos (somente via `service.ts`)
- `mod_gestao` — leitura de quartos, tipos de utente e modo SOAP (só via `service.ts`, ainda sem função)

## 6. Permissões Atómicas Utilizadas
- `clinica.resident.view`
- `clinica.resident.write`
- `clinica.resident.watch`
- `clinica.nursing.view`
- `clinica.meds.write`
- `clinica.vitals.write`
- `clinica.note.write`
- `clinica.note.sign`
- `clinica.note.validate`
- `clinica.alert.view`
- `clinica.alert.resolve`
- `clinica.handover.write`

## 7. Regras de Negócio & Testes de Invariante
- Nenhuma regra de domínio nesta fase.
- As travas da fundação ficam em `tests/invariants/`, sem importar este `service.ts`.
