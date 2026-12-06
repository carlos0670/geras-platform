# ADR-0010: Centro de dia, fim de semana e regime de estadia

- **Data:** 2026-12-06
- **Estado:** Aceite
- **Módulos afetados:** clinica, financeiro, gestao

## Contexto
O lar acolhe utentes em permanência, em centro de dia e ao fim de semana. Quem não dorme no lar pode não ter quarto. A mensalidade desses regimes não sai da matriz quarto × tipo. Os extras (cabeleireiro, refeição avulsa, podologia, diária extra) lançam-se na conta de qualquer regime, mesmo sem quarto.

## Decisão
1. **Regime:** `residents.stay_regime` é `permanente`, `centro_dia` ou `fim_de_semana`, com padrão `permanente`. A coluna entra pela migração aditiva `0005_stay_regime.sql`.
2. **Quarto:** o regime permanente exige `room_id` e ocupa vaga. Centro de dia e fim de semana podem ficar com `room_id` nulo. Sem quarto, não entram em `countActiveResidentsByRoom`. Com quarto de apoio, a lotação do quarto é validada e a ocupação conta.
3. **Contrato:** centro de dia e fim de semana gravam `monthly_cents` indicado no contrato, sem exigir `room_type_id` na matriz. O permanente com quarto continua a ler a matriz, salvo override manual motivado.
4. **Extras:** `extra_service_catalog` e `resident_charges` servem os três regimes. A ausência de quarto não bloqueia o lançamento.

## Alternativas Rejeitadas (NÃO FAZER)
- ❌ Não obrigar quarto a centro de dia ou fim de semana.
- ❌ Não contar na ocupação um utente sem `room_id`.
- ❌ Não exigir a matriz de tipo de quarto para a mensalidade desses regimes.
- ❌ Não criar uma tabela de utentes à parte para o centro de dia.
- ❌ Não reescrever `docs/SCHEMA.sql` nem `0001_initial.sql`.

## Prova no Código (Travas)
- Migração: `db/migrations/0005_stay_regime.sql` e `scripts/migrate.ts`
- Ficha: `src/modules/clinica/service.ts` (`saveResident`, `countActiveResidentsByRoom`)
- Contrato e extras: `src/modules/financeiro/service.ts` (`saveContract`, `saveCharge`)
- Teste: `tests/invariants/adr-0010-stay-regime.test.ts`
