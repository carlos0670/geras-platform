# Índice de Decisões de Arquitetura (ADRs)

**Regra de Ouro Anti-Regressão:** NUNCA apague um ADR. Quando uma decisão evoluir, crie um novo `00XX-*.md` e marque o anterior como `Substituída por ADR-00XX`.

| ID | Título | Estado | Data | Módulos Afetados |
| :--- | :--- | :--- | :--- | :--- |
| [ADR-0001](./0001-monolito-modular-e-stack.md) | Monólito Modular com rotas reais e stack consolidada | Aceite | 2026-12-05 | todos |
| [ADR-0002](./0002-isolamento-facility-id.md) | Isolamento estrito multi-tenant por `facility_id` | Aceite | 2026-12-05 | core, gestao, todos |
| [ADR-0003](./0003-rbac-permissoes-atomicas.md) | RBAC unificado por permissões atómicas (`fail-closed`) | Aceite | 2026-12-05 | core, gestao, todos |
| [ADR-0004](./0004-transacoes-rh-ferias-escala.md) | Transações atómicas em férias, trocas e revisão retroativa da escala | Aceite | 2026-12-05 | rh, rececao |
| [ADR-0005](./0005-financeiro-centimos-e-adapters.md) | Rigor financeiro em cêntimos, imutabilidade, modelos de contrato e adapters | Aceite | 2026-12-05 | financeiro, gestao, estrutura |
| [ADR-0006](./0006-pda-offline-e-webhooks-queue-first.md) | Quiosque PDA sem colisão de PIN, fila offline e webhooks *queue-first* | Aceite | 2026-12-05 | pda, rececao, financeiro |
| [ADR-0007](./0007-rh-corte-dia-20-e-aprovacao-extras.md) | Fecho de ponto configurável (corte dia 20) e aprovação explícita de horas extras | Aceite | 2026-12-05 | rh, financeiro, gestao |
| [ADR-0008](./0008-stock-utentes-farmacia-e-baixas.md) | Stock de utentes, farmácia e baixas com comprovativo | Aceite | 2026-12-06 | financeiro, rh, pda, gestao |
| [ADR-0009](./0009-tickets-internos-e-coordenacao.md) | Tickets internos, coordenação multi-setor e privacidade por setor | Aceite | 2026-12-06 | tickets, clinica, estrutura, pda, gestao, core |
| [ADR-0010](./0010-centro-de-dia-e-regime-estadia.md) | Centro de dia, fim de semana e regime de estadia | Aceite | 2026-12-06 | clinica, financeiro, gestao |
| [ADR-0011](./0011-camada-qa-e-build-time-stripping.md) | Camada isolada de QA, *impersonation* real e *build-time stripping* | Aceite | 2026-12-10 | core, ui, config |
