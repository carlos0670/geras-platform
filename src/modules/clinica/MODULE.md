# MODULE.md — Contrato Local do Módulo Utentes & Clínica

> Id `mod_clinica`. Rota `/clinica` em `src/routes/clinica.tsx`, composta por `ClinicaPage.tsx`. Depende só de `mod_gestao`.

## 1. Responsabilidade
Utentes, familiares, medicação, sinais vitais, notas SOAP, alertas e passagem de turno. Não fatura, não gere a escala e não escreve quartos nem limiares.

A ficha guarda NIF, SNS, documento, tipo, regime de estadia, quarto e familiares, com um responsável financeiro quando há familiares. A enfermaria administra ou recusa medicação (ocorrência) e move a prescrição para `med_history`. Os sinais entram em inteiros; a temperatura fica em décimos e a UI mostra °C. Fora do limiar, ou com palavra crítica, abre-se um alerta. O SOAP formal vai de rascunho a assinada e depois validada; o simplificado publica. A nota assinada ou publicada só muda por adenda. A passagem de turno prepara o rascunho a partir das ocorrências e a aprovação fica imutável.

## 2. ADRs que Governam este Módulo
- `ADR-0001` (§1 Monólito Modular, §2 Isolamento, §3 RBAC, §10 Regime de Estadia)

## 3. Tabelas Próprias (Escrita exclusiva deste módulo)
`residents`, `families`, `care_events`, `alerts`, `meds`, `med_history`, `clinical_notes`, `clinical_note_addenda`, `handovers`.

## 4. Contrato Público (`service.ts`)
- `listResidentsForTenant` / `readResidentFileForTenant` — ficha, familiares e responsável financeiro do lar
- `countActiveResidentsByRoom` — utentes ativos ou internados com quarto; sem quarto não ocupam vaga
- `recordFieldCareForTenant` — ocorrência idempotente e alerta; o chamador valida `pda.record.create`
- `listResidents` / `saveResident` / `setResidentWatch` — fichas da sessão
- `readNursing` / `prescribeMed` / `administerMed` / `refuseMed` / `removeMed` / `recordVitals` — enfermaria
- `saveClinicalNote` / `signClinicalNote` / `validateClinicalNote` / `publishClinicalNote` / `addClinicalAddendum` — SOAP
- `listAlerts` / `resolveAlert` — alertas clínicos
- `readHandoverView` / `prepareHandover` / `saveHandover` / `approveHandover` — passagem de turno

## 5. Dependências de Outros Módulos (somente via `service.ts`)
- `gestao.readClinicalReference({ facilityId })` — modo SOAP, limiares, quartos e tipos, sem permissão de configuração

## 6. Permissões Atómicas Utilizadas
`clinica.resident.view`, `clinica.resident.write`, `clinica.resident.watch`, `clinica.nursing.view`, `clinica.meds.write`, `clinica.vitals.write`, `clinica.note.write`, `clinica.note.sign`, `clinica.note.validate`, `clinica.alert.view`, `clinica.alert.resolve`, `clinica.handover.write`.

## 7. Regras de Negócio & Testes de Invariante
- Sem sessão `work`, `/clinica` vai para `/login`. Sem `clinica.*`, a rota responde 403. A aba segue a permissão.
- Cada escrita valida uma permissão atómica, filtra `facility_id` da sessão e, com vários efeitos, corre em transação com `writeAudit`.
- Quartos, tipos, modo SOAP e limiares leem-se por `readClinicalReference`. Não há SQL às tabelas da gestão.
- A contagem por quarto não devolve nomes nem ficha. Alta e óbito ficam de fora.
- Piso sem alojamento e quarto sem vaga recusam admissão. Familiares exigem um responsável financeiro.
- O permanente exige quarto e ocupa vaga. Centro de dia e fim de semana podem ficar sem quarto e, nesse caso, não entram na ocupação. O quarto de apoio valida a lotação.
- Prova do regime: `tests/invariants/stay-regime.test.ts`.
- Medicação removida fica no histórico. Sinais e palavras críticas abrem alerta. A temperatura da UI converte-se para décimos sem float.
- SOAP formal: rascunho, assinada, validada. Simplificado: rascunho, publicada. Depois disso, só adenda.
- A passagem aprovada não volta a rascunho. A ocorrência de campo com o mesmo identificador não se duplica.
- Prova: `tests/invariants/clinica.test.ts`.


## Enfermaria (2026-12-28)

- Medicação em ronda por atraso/agora/agendada/SOS/tratadas; motivo de recusa/remoção fica na linha e é obrigatório nessas ações; administrar/recusar retira da ronda sem apagar o registo.
- Sinais vitais mostram unidades e destacam valores fora dos limiares configurados.
- Alertas têm idade, prioridade e dono (`assigned_to`, migration `0004`); “Assumir” regista responsável e auditoria.
