# ADR-0007: Fecho de ponto configurável (corte dia 20) e aprovação explícita de horas extras
- **Data:** 2026-12-05
- **Estado:** Aceite
- **Módulos afetados:** rh, financeiro, gestao

## Contexto
A operação do lar encerra a folha de presença no dia 20 de cada mês (horas e faltas a partir do dia 21 transitam para o mês seguinte) e exige validação humana explícita antes de pagar ou compensar horas extras, sendo o perfil aprovador configurável pela gestão.

## Decisão
1. **Corte configurável:** `facility_settings.payroll_cutoff_day` (padrão `20`, faixa `1..31`). Cada `timesheet_closings` grava explicitamente `period_start` e `period_end` (ex.: `21/(m-1)` até `20/m`).
2. **Ponto híbrido:** `attendance_records` aceita origens `ponto_kiosk`, `portaria` e `manual` (ajuste manual exige motivo obrigatório e guarda o valor original).
3. **Aprovação de horas extras:** excessos acima do turno planeado + tolerância criam `overtime_requests` em `pendente_aprovacao`. Exige permissão `rh.overtime.approve` (atribuível a qualquer perfil via seletor em *Configuração do Lar → Clínica & RH*). Proibida autoaprovação (exceto último admin auditado).
4. **Trava de fecho:** `timesheet_closings` não pode transitar para `fechado` enquanto existirem divergências sem resolução ou `overtime_requests` em `pendente_aprovacao` dentro do período. Ao fechar, grava snapshot imutável em `timesheet_closing_lines`.

## Alternativas Rejeitadas (NÃO FAZER)
- ❌ Não fixar o ciclo mensal em dia `1..31` ignorando `payroll_cutoff_day`.
- ❌ Não incluir horas extras automaticamente no fecho sem aprovação registada.
- ❌ Não permitir que o próprio colaborador aprove as suas horas extras.
- ❌ Não editar diretamente um `timesheet_closings` já `fechado`.

## Prova no Código (Travas)
- Regras puras: `src/modules/rh/rules.ts` (`computePayrollWindow`, `detectOvertime`)
- Fecho: `src/modules/rh/service.ts` (`closeTimesheet`)
- Teste de regressão: `tests/invariants/adr-0007-timesheet-cutoff.test.ts`
