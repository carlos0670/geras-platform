# ADR-0008: Stock de utentes, farmácia e baixas com comprovativo
- **Data:** 2026-12-06
- **Estado:** Aceite
- **Módulos afetados:** financeiro, rh, pda, gestao

## Contexto
O stock do lar mistura material interno com consumíveis que saem para um utente. A farmácia do utente chega por três vias: a família traz, a farmácia fatura em nome do utente, ou a farmácia fatura o lar e o lar pode repercutir. O ponto distingue turno sem picagem de falta já confirmada. A baixa nasce com o colaborador, leva comprovativo e só entra na escala depois de o RH a rever.

## Decisão
1. **Âmbito do artigo:** `supply_items.usage_scope` é `interno`, `utente` ou `misto`. `default_charge_cents` é o preço de repercussão, em cêntimos, ou nulo.
2. **Saída para utente:** `stock_movements.movement_type` passa a incluir `saida_utente`, com `resident_id`. O lançamento na conta do utente cria o movimento, atualiza o saldo e abre `resident_charges` na mesma transação. Não há `DELETE` do movimento.
3. **Farmácia do utente:** `resident_inventory` guarda o saldo no quarto do utente. `resident_inventory_movements` regista `entrada_familia` (`sem_cobranca`), `entrada_farmacia` com `reembolso_utente` ou `fatura_lar`, `consumo_utente` e `ajuste`. `fatura_lar` abre `supplier_bills` e, se pedido, `resident_charges`.
4. **Baixa:** `staff_absences.status` nasce `pendente` quando o colaborador submete. O RH com `rh.attendance.manage` edita datas, tipo ou notas, aprova ou recusa. A aprovação marca `AUS` nas células abertas. O fecho da folha recusa `pendente` no período.
5. **Ponto:** origem `enfermaria` junta-se a `ponto_kiosk`, `portaria` e `manual`. Turno sem picagem e sem ausência aprovada é divergência. Ausência aprovada confirma a falta.
6. **Anexo:** foto ou PDF vai para `attachments` com `entity_type = 'staff'`. `/storage` serve `application/pdf` com `x-content-type-options: nosniff`.

## Alternativas Rejeitadas (NÃO FAZER)
- ❌ Não reescrever `docs/SCHEMA.sql` nem `0001_initial.sql`. A mudança é a migração aditiva `0002`.
- ❌ Não apagar movimentos de stock, de farmácia do utente, faturas ou pagamentos para corrigir um lançamento.
- ❌ Não deixar o colaborador aprovar a própria baixa nem fechar a folha com baixa pendente.
- ❌ Não pintar `FER` ou `AUS` na grelha manual. A ausência aprovada é que marca `AUS`.
- ❌ Não filtrar a UI por `role` ou `job_function`. A revisão exige `rh.attendance.manage`.

## Prova no Código (Travas)
- Migração: `db/migrations/0002_stock_utentes_baixas.sql` e `scripts/migrate.ts`
- Stock e farmácia: `src/modules/financeiro/service.ts`
- Baixa e ponto: `src/modules/rh/service.ts`, `src/modules/pda/routes/PessoalPage.tsx`
- Testes: `tests/invariants/adr-0008-stock-utentes.test.ts`, `tests/invariants/adr-0007-clinical-rh.test.ts`
