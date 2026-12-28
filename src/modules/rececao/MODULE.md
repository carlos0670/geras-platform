# MODULE.md — Contrato Local do Módulo Receção & Famílias

> Id `mod_rececao`. Rota `/rececao` em `src/routes/rececao.tsx`, composta por `RececaoPage.tsx`. Depende de `mod_clinica` e `mod_rh`.

## 1. Responsabilidade
Portaria, visitas e canal familiar. Não altera a ficha clínica, a folha de ponto nem a configuração do lar.

A visita percorre pedido, aprovado ou recusado, entrada e saída. A portaria abre a passagem de uma visita aprovada e, ao fechar, passa a visita a saída. A entrada sem marcação e a saída de utente nascem já em entrada, com a passagem no mesmo passo. O colaborador que entra ou sai pela portaria fica no ponto com origem `portaria`, pela função pública do RH. A mensagem familiar fica no canal; no WhatsApp entra também na caixa de saída.

No ecrã escolhe-se o dia, para trás e para a frente. A folha separa em três secções simultâneas **Colaboradores — Escala do dia** (puxando a escala do dia do RH via `rh.readDayScaleForTenant`), **Utentes** e **Visitas e Familiares**. Quem entra fora da escala gera aviso imediato na Portaria e alerta prioritário no Ponto do RH. Quem está fora fica em destaque, com a hora de saída e um aviso. A pesquisa de cada secção sugere o nome e abre ou fecha a passagem num clique. O botão **Ecrã cheio** deixa só as três tabelas (colaboradores, utentes, visitas) para introduzir entrada/saída como no Excel da portaria, com três visualizações (Compacta, Confortável, Grande/tátil), ajustador de altura das linhas, preferência guardada no navegador e saída fácil (Esc ou botão); quem está dentro fica destacado.

## 2. ADRs que Governam este Módulo
- `ADR-0001` (§2 Isolamento, §3 RBAC, §8 Webhooks Queue-First)

## 3. Tabelas Próprias (Escrita exclusiva deste módulo)
`visits`, `gate_passes`, `family_messages`, `whatsapp_outbox`. `webhook_inbound_queue` continua deste módulo e ainda não tem handler HTTP.

## 4. Contrato Público (`service.ts`)
- `readGate` / `openStaffGate` / `openResidentGate` / `openVisitGate` / `closeGate` — folha do dia (entrada/saída de colaborador aceita `manualTime` `HH:mm` e `manualReason` obrigatória quando difere da hora atual)
- `readVisits` / `requestVisit` / `approveVisit` / `refuseVisit` / `cancelVisit` / `registerWalkIn` — visitas e entrada sem marcação
- `readFamilyChannel` / `sendFamilyMessage` — canal e relatório
- `enqueueInvoiceNotice` — caixa de saída do aviso de fatura, chamada pelo financeiro depois de `financeiro.whatsapp.notify`

## 5. Dependências de Outros Módulos (somente via `service.ts`)
- `clinica.listResidentsForTenant` / `clinica.readResidentFileForTenant` — utentes e familiares do lar, sem permissão de clínica na chamada
- `rh.listStaffForTenant` — colaboradores ativos, sem vencimento e sem `rh.staff.view`
- `rh.readDayScaleForTenant` — escala diária dos colaboradores (`scale_cells`) do lar
- `rh.recordAttendanceForTenant` — ponto de entrada e saída com origem `portaria`, preservação da hora real do sistema (`original_clock_in`/`original_clock_out`), marcação `pendente_rh` para ajustes manuais e sinalização automática de entrada fora da escala, depois de `rececao.portaria.manage`

## 6. Permissões Atómicas Utilizadas
`rececao.portaria.manage`, `rececao.visit.view`, `rececao.visit.manage`, `rececao.family.communicate`.

## 7. Regras de Negócio & Testes de Invariante
- Sem sessão `work`, `/rececao` vai para `/login`. Sem `rececao.*`, a rota responde 403. A aba segue a permissão.
- Cada escrita valida uma permissão atómica, filtra `facility_id` da sessão e, com vários efeitos, corre em transação com `writeAudit`.
- Não há SQL às tabelas da clínica, do RH ou da gestão. A portaria não usa leituras `read*(token)` que exigem `config.*`.
- Pedido segue para aprovado, recusado ou cancelado. Aprovado segue para entrada ou cancelado. Entrada segue para saída.
- Fechar a passagem do colaborador fecha o ponto. O RH exige pelo menos um minuto entre entrada e saída; se o ponto falha, a passagem reabre.
- Alterar manualmente a hora de entrada/saída (`Europe/Lisbon`) exige justificação (`manualReason`), grava a hora real do servidor em `original_clock_in`/`original_clock_out` e deixa o registo como `pendente_rh` até aprovação/ajuste do RH (bloqueando o fecho da folha no período).
- Entrar sem turno trabalhável na escala do dia grava evento auditado (`attendance.off_schedule`) e gera aviso imediato na Portaria e no Ponto do RH.
- A mensagem de WhatsApp grava o canal e a caixa de saída na mesma transação. Sem telefone, recusa.
- Datas na interface em português. A interface não mostra nomes de permissões nem identificadores.
- Prova: `tests/invariants/rececao.test.ts`.
- UI: Portaria reconcilia escala/entradas; visitas pendentes por urgência/idade; famílias por responder primeiro com última mensagem (sem marca de leitura registada).
