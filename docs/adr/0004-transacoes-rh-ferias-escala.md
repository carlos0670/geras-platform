# ADR-0004: Transações atómicas em férias, trocas e revisão retroativa da escala
- **Data:** 2026-12-05
- **Estado:** Aceite (corrige fluxos partidos de férias e trocas do protótipo `0.5.0`)
- **Módulos afetados:** rh, rececao

## Contexto
No protótipo legado, aprovar férias na Escala (`setVacationRequest`) não descontava o saldo de `staff`, enquanto `approveVacation` descontava o saldo sem atualizar o pedido. Confirmar uma troca de turno (`confirmShiftSwap`) não atualizava `scale_cell`. Além disso, faltava mecanismo seguro para corrigir erros passados na escala e remarcar férias futuras.

## Decisão
1. **Férias:** uma única transação aprova o pedido, desconta saldo (`vacation_previous` primeiro, depois `vacation_left`), atualiza `scale_cell`, audita e enfileira notificação. Férias aprovadas com datas futuras (`data > hoje`) podem ser remarcadas ou canceladas na mesma lógica transacional (devolvendo/recalculando saldo e limpando células).
2. **Trocas de turno:** confirmar uma troca reescreve atomicamente `scale_cell` dos dois colaboradores envolvidos.
3. **Edição retroativa da escala:** enquanto o ciclo de folha estiver aberto, até 3 dias atrás (configurável) edita com motivo + registo em `scale_revisions`; mais de 3 dias atrás exige permissão `rh.scale.edit_past` + motivo + marca de retificação. Em ciclos já fechados, a escala fica congelada e correções entram em `timesheet_adjustments` no ciclo seguinte.

## Alternativas Rejeitadas (NÃO FAZER)
- ❌ Não criar duas funções separadas para aprovar pedido e descontar saldo de férias.
- ❌ Não confirmar troca de turno sem atualizar `scale_cell` na mesma transação.
- ❌ Não permitir alterar dias já gozados de férias ou escalas pertencentes a folhas de presença já fechadas.

## Prova no Código (Travas)
- Serviços: `src/modules/rh/service.ts` (`approveVacation`, `rescheduleVacation`, `confirmShiftSwap`, `editScaleCell`)
- Tabelas: `scale_revisions`, `timesheet_adjustments`
- Teste de regressão: `tests/invariants/adr-0004-rh-transactions.test.ts`
