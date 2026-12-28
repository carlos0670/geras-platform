# Módulo Tickets (`src/modules/tickets/`)

**ADR regente:** [ADR-0001](../../../docs/adr/0001-arquitetura-consolidada.md) (§9 — Tickets Internos Multi-Setor).

## Responsabilidade
Coordenação interna entre setores (Admissão de Utente, Mudança de Quarto, Alta/Saída, Vistoria e Avaria coordenada), com máquina de estado fechada, fecho duplo (`internal` vs. `requester_confirmation`), sub-tarefas por setor com isolamento de instruções sensíveis e ordenação de templates por uso nos últimos 90 dias.

## Contratos Públicos (`service.ts`)
- `readTicketsBoard(token, filters)` — lista fila filtrada por setor(es) derivados das permissões atómicas do utilizador e templates ordenados por uso (90 dias).
- `readTicketDetail(token, ticketId)` — devolve detalhe do ticket filtrando `sector_instructions` e comentários `sector_only` aos setores autorizados.
- `createTicket(token, input)` — cria ticket (com sub-tarefas iniciais e auditoria) dentro de transação.
- `updateSubtaskStatus(token, input)` — atualiza estado da sub-tarefa do setor autorizado.
- `transitionTicket(token, input)` — executa transições válidas da máquina de estado.
- `confirmTicketClosure(token, input)` / `reopenTicket(token, input)` / `cancelTicket(token, input)` — fecho duplo, devolução com motivo obrigatório e cancelamento auditado.
- `addTicketComment(token, input)` — comentário geral ou restrito ao setor.
- `createCoordinationTicketForTenant(txOrPool, input)` — contrato interno multi-módulo para `clinica`, `estrutura`, `pda` e `rh` (troca de turno aceite) criarem tickets sem importação circular.
- `closeCoordinationTicketForTenant(tx, input)` — o módulo dono do processo conclui/cancela o seu ticket (idempotente em estado terminal), com comentário de sistema e auditoria.
- `countOpenTickets(token)` — contagem de tickets abertos relevantes para o badge na barra lateral.

## Invariantes
- Zero importações de `repo.ts` de outros módulos (ADR-0001 §1).
- Zero comparações de nomes de perfil ou cargo (ADR-0001 §3); filas de setor derivadas apenas de permissões atómicas.
- Todas as queries filtradas por `facility_id = $1` (ADR-0001 §2).
- Prova: `tests/invariants/tickets.test.ts`.
- Snapshot `resident_safe_label` (`Pronome + Último Nome`) sem NIF, SNS ou dados clínicos na descrição geral.
- UI: abertos mais antigos primeiro, responsável por setor com sub-tarefas, idade e ausência de prazo registado explícita, ação Abrir junto ao título, tabela compacta sem colunas vazias; contadores e filtros leem a mesma lista (contagem em cada estado e «A mostrar X de Y»), filtro de setor com etiqueta visível.
