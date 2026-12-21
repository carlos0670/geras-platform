# AGENTS.md — Constituição de Engenharia do G.E.R.A.S.

Este ficheiro governa todas as alterações de código, schema e documentação neste repositório.
Qualquer agente ou desenvolvedor DEVE respeitar estas regras antes de editar qualquer ficheiro.

---

## 1. Identidade & Versionamento
- **Produto:** G.E.R.A.S. (Gestão de Residência Sénior — LusitanIA)
- **Versionamento:** SemVer (`MAJOR.MINOR.PATCH`). Pré-produção: `0.1.0+`; primeira produção: `1.0.0`.
- **Stack obrigatória:** React 19 + TanStack Start + Tailwind CSS 4 + PostgreSQL (`pg`) + Zod + TypeScript strict.
- **Proibido adicionar dependências órfãs:** não instalar ORMs/query builders (ex.: Kysely, Prisma) ou SDKs sem aprovação em ADR.

---

## 2. Carregamento Progressivo de Contexto (Leia ANTES de codificar)
1. Ler este `AGENTS.md`.
2. Antes de qualquer alteração estrutural ou de regra de negócio, ler `docs/adr/INDEX.md` e `docs/adr/0001-arquitetura-consolidada.md`.
3. Ao trabalhar num domínio específico, ler `src/modules/<dominio>/MODULE.md` (se existir) e `docs/RBAC.md`.
4. Ao criar ou alterar telas/componentes, seguir `docs/UI_STANDARDS.md` e `src/ui/tokens.css`.

---

## 3. Regras Invioláveis (Travas de Arquitetura)
1. **Fronteira de Módulos:** Um módulo em `src/modules/<A>/` NUNCA importa `repo.ts` nem qualquer ficheiro de `routes/` de `src/modules/<B>/`. Comunicação entre módulos ocorre exclusivamente via `service.ts`, `types.ts`, `schemas.ts` ou `rules.ts` públicos.
2. **Isolamento Multi-Tenant:** TODA query SQL em tabelas de negócio DEVE filtrar por `facility_id = $1` obtido da sessão validada ou do aparelho autorizado. Nunca usar `SELECT ... LIMIT 1` em `facilities`.
3. **RBAC Único e Fail-Closed:**
   - Proibido usar `if (user.role === '...')` ou `if (staff.job_function === '...')` em rotas, serviços ou UI.
   - Toda ação valida exatamente uma permissão atómica (`dominio.recurso.acao`) via middleware ANTES de qualquer escrita.
   - Falha de sessão, área, tenant ou permissão devolve SEMPRE `401`/`403` (nunca `fail-open`).
4. **Validação Zod + Transações:**
   - Toda entrada HTTP ou Server Function passa por schema Zod.
   - Operações com múltiplos efeitos (aprovar/remarcar férias, confirmar troca, aprovar compra/entrada de stock, emitir fatura, fechar folha de ponto) correm obrigatoriamente dentro de transação SQL (`BEGIN ... COMMIT`).
5. **Rigor Financeiro:**
   - Todo valor monetário é inteiro em cêntimos (`BIGINT`, sufixo `_cents`); taxas em pontos base (`INTEGER`, sufixo `_bps`). Nunca usar `FLOAT`/`DOUBLE`.
   - Proibido `DELETE` em faturas emitidas, pagamentos, movimentos de stock ou folhas fechadas. Correções fazem-se por estorno/nota de crédito/acerto auditado.
   - Segredos de integração (`facility_integrations`) são cifrados com AES-256-GCM; a UI nunca recebe a chave em claro.
6. **Campo, Webhooks & QA:**
   - Quiosque PDA exige seleção do cuidador antes do PIN; bloqueio por colaborador (nunca pelo aparelho); eventos com `client_event_uuid` idempotente.
   - Webhooks (WhatsApp / Pagamentos) validam assinatura e gravam o payload bruto na fila ANTES de responder HTTP `200`.
   - Camada `src/core/qa/` só existe quando `BUILD_QA_LAYER=true` e `APP_ENV !== 'production'`; produção elimina-a no build.
7. **Design System Pinheiro Manso (`docs/UI_STANDARDS.md`):**
   - Proibido usar cores Tailwind cruas nos componentes. Usar apenas tokens semânticos de `src/ui/tokens.css`.
   - Usar exclusivamente `<DataTable>`, `<StatusBadge>`, `<Btn>`, `<Sheet>` e `<Notice>` de `src/ui/`.

---

## 4. Protocolo Obrigatório de Mudança
1. Verificar `docs/adr/INDEX.md` para garantir que a mudança não contradiz um ADR aceite.
2. Em produção (`1.0.0+`), nunca apagar ADRs antigos: criar `docs/adr/00XX-titulo-curto.md` (com *Alternativas Rejeitadas*), marcar o antigo como `Substituída por ADR-00XX` e atualizar `docs/adr/INDEX.md`.
3. Garantir que `docs/SCHEMA.sql` e `db/migrations/0001_initial.sql` permanecem byte-a-byte iguais (`npm run check:boundaries`).
4. Criar ou atualizar o teste de invariante correspondente em `tests/invariants/`.
5. Atualizar `src/modules/<dominio>/MODULE.md` e `docs/ARQUITETURA.md` quando o comportamento do domínio mudar.

---

## 5. Separação de Modos
- **Modo Arquiteto / Auditor (padrão):** somente leitura. Analisa impacto, audita código contra ADRs e propõe plano sem editar ficheiros.
- **Modo Execução:** ativado após aprovação explícita do responsável pelo projeto.
