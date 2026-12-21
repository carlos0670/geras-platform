# ADR-0001: Arquitetura Consolidada do G.E.R.A.S. (Baseline Pré-Produção)

- **Estado:** Aceite
- **Data:** 2026-12-21
- **Âmbito:** Todo o repositório (`core`, `ui`, `config`, `db`, e os 9 módulos em `src/modules/`: `visao-geral`, `gestao`, `estrutura`, `clinica`, `pda`, `rececao`, `rh`, `financeiro` e `tickets`)

## Contexto
O projeto foi revisto em fase de pré-produção (`0.1.0+`) para consolidar o schema de base de dados, a documentação e as decisões de arquitetura num ponto de partida único e limpo, sem remendos históricos nem migrações intermédias. A partir da primeira versão de produção (`1.0.0`), toda evolução de schema volta a ser feita por migrações estritamente aditivas e novas decisões criam `ADR-0002`, `ADR-0003`, etc. (nunca apagando ADRs após `1.0.0`).

## Decisões Consolidadas

1. **Monólito Modular e Stack:** React 19, TanStack Start/Router, Tailwind CSS 4, PostgreSQL (`pg`), Zod e TypeScript strict. O acesso a dados (`repo.ts`) e as vistas/server functions (`routes/`) são privados a cada módulo; a comunicação entre módulos ocorre exclusivamente via `service.ts`, `types.ts`, `schemas.ts` ou `rules.ts` públicos. Nenhuma dependência externa ou ORM sem ADR próprio.
2. **Isolamento Multi-Tenant (`facility_id`):** Todas as tabelas de negócio têm `facility_id UUID NOT NULL` e toda query SQL filtra por `facility_id = $1` obtido da sessão validada ou do aparelho autorizado. Proibido `SELECT ... LIMIT 1` em `facilities`. Em produção, cada lar opera na sua própria instalação/base de dados.
3. **RBAC Único e Fail-Closed:** Permissões atómicas (`dominio.recurso.acao`) são a única fonte de verdade no servidor e na UI. Proibido comparar `user.role ===` ou `staff.job_function ===`. Falha de sessão, área, tenant ou permissão devolve sempre `401`/`403`. A UI nunca exibe botões que resultem em `403`.
4. **Validação Zod e Transações:** Toda entrada HTTP ou Server Function passa por schema Zod. Operações com múltiplos efeitos (férias, remarcação futura, trocas de turno, revisão retroativa da escala em 3 camadas, aprovação de compra/entrada de stock, emissão de fatura, fecho mensal de ponto) correm dentro de transação SQL (`BEGIN ... COMMIT`).
5. **RH, Ponto e Fecho Configurável:** Ciclo de fecho configurável por lar (`payroll_cutoff_day`, padrão dia 20), duração diária do turno por colaborador (`staff.daily_shift_minutes`, padrão `480`), aprovação explícita de horas extras (`rh.overtime.approve`) sem autoaprovação (exceto último admin auditado) e bloqueio do fecho enquanto houver extras ou registos manuais da portaria (`attendance_records.approval_status = 'pendente_rh'`) pendentes. A portaria aceita hora manual (`Europe/Lisbon`) com justificação obrigatória, preservando `original_clock_in`/`original_clock_out` até validação ou retificação pelo RH (`rh.attendance.manage`). A folha individual de presença imprime-se em A4 vertical para qualquer mês anterior. Baixas/faltas com comprovativo e aprovação pela Direção/RH.
6. **Rigor Financeiro e Adapters:** Valores monetários inteiros em cêntimos (`BIGINT`, sufixo `_cents`), taxas em pontos base (`INTEGER`, sufixo `_bps`). Proibido `FLOAT`/`DOUBLE` e proibido `DELETE` em faturas emitidas, pagamentos, movimentos de stock, cobranças recorrentes (`resident_recurring_charges`, pausadas/reativadas por `active`/`ends_on`) ou folhas fechadas. Correções fazem-se por estorno/nota de crédito/acerto auditado. Faturação por utente pré-visualiza e agrupa mensalidade base, recorrentes e extras selecionáveis numa transação única. `Compras & Serviços` unifica pedidos de compra, faturas de manutenção e despesas diretas (`supplier_bills` com categoria explícita). Segredos em `facility_integrations` cifrados com AES-256-GCM. Faturação e pagamentos desacoplados via `FiscalAdapter` e `PaymentGatewayAdapter`.
7. **Stock de Utentes e Farmácia:** Stock geral (`supply_items` + `stock_movements`) suporta `usage_scope` (`interno`, `utente`, `misto`) e saídas `saida_utente`. Inventário individual (`resident_inventory` + `resident_inventory_movements`) controla propriedade (`familia`, `farmacia_utente`, `farmacia_lar`) com criação de conta a pagar/cobrança na mesma transação quando aplicável.
8. **Quiosque PDA Offline e Webhooks *Queue-First*:** Quiosque PDA exige seleção do cuidador antes do PIN de 4 dígitos, com bloqueio por colaborador (nunca pelo aparelho). Eventos offline usam `client_event_uuid` idempotente. Webhooks (WhatsApp / Pagamentos) validam assinatura HMAC e gravam o payload bruto na fila antes de responder HTTP `200`.
9. **Tickets Internos Multi-Setor:** Módulo `src/modules/tickets/` com templates (`ticket_templates`), sub-tarefas por setor (`ticket_subtasks`), comentários com visibilidade `general` ou `sector_only` (`ticket_comments`) e privacidade estrita por setor. Avaria cria ordem de manutenção integrada; demais tickets usam confirmação pelo requerente ou fecho interno.
10. **Regime de Estadia (Centro de Dia e Fim de Semana):** `residents.stay_regime` (`permanente`, `centro_dia`, `fim_de_semana`) permite admissão sem quarto nem mensalidade obrigatória para Centro de Dia e Fim de Semana, cobrando extras/serviços avulso em `resident_charges`.
11. **Camada Isolada de QA e *Build-Time Stripping*:** `src/core/qa/` oferece aviso visual de ambiente de teste e modo *"Ver como"* real usando apenas cookie `HttpOnly` `geras_qa_origin` (sem alterar tabelas de negócio). Em produção, `BUILD_QA_LAYER=false` elimina fisicamente todo o código de QA no build, e `APP_ENV=production` bloqueia `ENABLE_DEV_AUTH=true` e `BUILD_QA_LAYER=true`.
12. **Baseline Única de Schema:** `docs/SCHEMA.sql` e `db/migrations/0001_initial.sql` são espelhos byte-a-byte verificados por `npm run check:boundaries` (incluindo `attendance_records.approval_status`, `extra_service_catalog.is_recurring_default` e `resident_recurring_charges`), com o seed mínimo (`db/seed/0001_minimo.sql`) já incluindo os 8 perfis, permissões e os 5 templates de tickets, e `npm run seed:demo` autocontido com histórico fechado dinâmico até hoje (`--reset` e `--with-pending` apenas fora de produção).

## Matriz de Conformidade (Como Verificar se o Sistema Segue Este ADR)

| # | Decisão | Onde está no código | Verificação automática |
| :--- | :--- | :--- | :--- |
| 1 | Monólito Modular e Stack | `src/modules/*` (`service.ts`/`types.ts`/`schemas.ts`/`rules.ts` públicos; `repo.ts` e `routes/` privados), `package.json` | `npm run check:boundaries` · `tests/invariants/boundaries.test.ts` |
| 2 | Isolamento Multi-Tenant (`facility_id`) | `src/core/db/`, todos os `repo.ts`, `docs/SCHEMA.sql` | `tests/invariants/tenant-isolation.test.ts` |
| 3 | RBAC Único e Fail-Closed | `src/core/rbac/`, `src/core/auth/`, `docs/RBAC.md` | `npm run check:boundaries` · `tests/invariants/rbac.test.ts` · `access.test.ts` |
| 4 | Validação Zod e Transações | `schemas.ts` e `service.ts` de cada módulo, `src/core/db/transaction.ts` | `tests/invariants/rh-transactions.test.ts` |
| 5 | RH, Ponto e Fecho Configurável | `src/modules/rh/` (`daily_shift_minutes`, corte dia 20, extras, baixas) | `tests/invariants/rh.test.ts` · `clinical-rh.test.ts` · `timesheet-cutoff.test.ts` |
| 6 | Rigor Financeiro e Adapters | `src/modules/financeiro/`, `src/core/crypto/`, `src/modules/estrutura/` | `tests/invariants/financial-immutability.test.ts` · `financeiro.test.ts` · `estrutura.test.ts` · `pricing.test.ts` |
| 7 | Stock de Utentes e Farmácia | `src/modules/financeiro/` (`supply_items`, `resident_inventory`) | `tests/invariants/stock-utentes.test.ts` |
| 8 | Quiosque PDA Offline e Webhooks | `src/modules/pda/`, `src/modules/rececao/` | `tests/invariants/pda-and-webhooks.test.ts` · `pda-kiosk.test.ts` |
| 9 | Tickets Internos Multi-Setor | `src/modules/tickets/` | `tests/invariants/tickets.test.ts` |
| 10 | Regime de Estadia (Centro de Dia) | `src/modules/clinica/`, `src/modules/financeiro/` (`residents.stay_regime`) | `tests/invariants/stay-regime.test.ts` |
| 11 | Camada Isolada de QA (*Build-Time Strip*) | `src/core/qa/`, `vite.config.ts`, `Dockerfile` | `tests/invariants/qa-layer.test.ts` · `npm run build` |
| 12 | Baseline Única de Schema | `docs/SCHEMA.sql` == `db/migrations/0001_initial.sql`, `db/seed/0001_minimo.sql` | `npm run check:boundaries` · `npm run migrate` |

## Alternativas Rejeitadas
- **Manter 11 ADRs fragmentados e 5 migrações incrementais em pré-produção:** aumenta o custo de leitura de agentes e humanos e deixa remendos cronológicos entre documentos.
- **Usar ORM (Prisma/Kysely) ou SDKs extra:** adiciona dependências e esconde queries SQL que precisam de auditoria explícita de `facility_id` e transações.
- **Colunas de *impersonation* em `staff_sessions`/`audit_log` ou flag QA em `facility_settings`:** rejeitado para não contaminar o schema nem a UI de produção com lógica de teste.
- **Segundo snapshot manual (`SCHEMA_COMPLETO.sql`):** rejeitado por risco de desatualização silenciosa.
- **Apagar faturas, movimentos ou folhas em vez de estornar:** rejeitado por quebrar rastreabilidade contabilística.
