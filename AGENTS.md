# AGENTS.md — Constituição de Engenharia do G.E.R.A.S.

Este ficheiro governa todas as alterações de código, schema e documentação neste repositório.
Qualquer agente (Antigravity, Cursor, Cline ou desenvolvedor) DEVE respeitar estas regras antes de editar qualquer ficheiro.

---

## 1. Identidade & Versionamento
- **Produto:** G.E.R.A.S. (Gestão de Residência Sénior — LusitanIA)
- **Versionamento:** SemVer (`MAJOR.MINOR.PATCH`). Fase de construção: `0.1.0+`; primeira produção: `1.0.0`.
- **Stack obrigatória (ADR-0001):** React 19 + TanStack Start + Tailwind CSS 4 + PostgreSQL (`pg`) + Zod + TypeScript strict.
- **Proibido adicionar dependências órfãs:** não instalar ORMs/query builders (ex.: Kysely, Prisma) ou SDKs sem aprovação em ADR.

---

## 2. Carregamento Progressivo de Contexto (Leia ANTES de codificar)
1. Sempre ler este `AGENTS.md`.
2. Antes de qualquer alteração estrutural ou de regra de negócio, ler `docs/adr/INDEX.md` e os ADRs relevantes.
3. Ao trabalhar num domínio específico, ler `src/modules/<dominio>/MODULE.md` (se existir) e `docs/RBAC.md`.
4. Ao criar ou alterar telas/componentes, seguir rigorosamente `docs/UI_STANDARDS.md` e `src/ui/tokens.css`.

---

## 3. Regras Invioláveis (Travas de Arquitetura)
1. **Fronteira de Módulos (ADR-0001):** Um módulo em `src/modules/<A>/` NUNCA importa `repo.ts` de `src/modules/<B>/`. Comunicação entre módulos ocorre exclusivamente via `service.ts` ou `types.ts` públicos.
2. **Isolamento Multi-Tenant (ADR-0002):** TODA query SQL em tabelas de negócio DEVE filtrar por `facility_id = $1` obtido da sessão validada ou do aparelho autorizado. Nunca usar `SELECT ... LIMIT 1` em `facilities`.
3. **RBAC Único e Fail-Closed (ADR-0003):**
   - Proibido usar `if (user.role === '...')` ou `if (staff.job_function === '...')` em rotas, serviços ou UI.
   - Toda ação valida exatamente uma permissão atómica (`dominio.recurso.acao`) via middleware ANTES de qualquer escrita.
   - Falha de sessão, área, tenant ou permissão devolve SEMPRE `401`/`403` (nunca `fail-open`).
4. **Validação Zod + Transações (ADR-0004):**
   - Toda entrada HTTP ou Server Function passa por schema Zod.
   - Operações com múltiplos efeitos (aprovar/remarcar férias, confirmar troca, aprovar compra/entrada de stock, emitir fatura, fechar folha de ponto) correm obrigatoriamente dentro de transação SQL (`BEGIN ... COMMIT`).
5. **Rigor Financeiro (ADR-0005):**
   - Todo valor monetário é inteiro em cêntimos (`BIGINT`, sufixo `_cents`). Nunca usar `FLOAT`/`DOUBLE`.
   - Proibido `DELETE` em faturas emitidas, pagamentos, movimentos de stock ou folhas fechadas. Correções fazem-se por estorno/nota de crédito/acerto auditado.
   - Segredos de integração (`facility_integrations`) são cifrados com AES-256-GCM; a UI nunca recebe a chave em claro.
6. **Campo & Webhooks Resilientes (ADR-0006):**
   - Quiosque PDA exige seleção do cuidador antes do PIN; bloqueio por colaborador (nunca pelo aparelho); eventos com `client_event_uuid` idempotente.
   - Webhooks (WhatsApp / Pagamentos) validam assinatura e gravam o payload bruto na fila ANTES de responder HTTP `200`.
7. **Design System Pinheiro Manso (UI_STANDARDS.md):**
   - Proibido usar cores Tailwind cruas (`bg-red-800`, `text-emerald-500`, etc.) nos componentes. Usar apenas tokens semânticos de `src/ui/tokens.css`.
   - Usar exclusivamente `<DataTable>`, `<StatusBadge>`, `<Btn>`, `<Sheet>` e `<Notice>` de `src/ui/`.

---

## 4. Protocolo Obrigatório de Mudança
Ao implementar ou alterar qualquer funcionalidade:
1. Verificar `docs/adr/INDEX.md` para garantir que a mudança não contradiz um ADR aceite.
2. Se a mudança **alterar ou substituir** uma decisão existente:
   - Criar `docs/adr/00XX-titulo-curto.md` (incluindo secção *Alternativas Rejeitadas*).
   - Atualizar o ADR antigo para `Estado: Substituída por ADR-00XX` (NUNCA apagar ADRs antigos).
   - Atualizar `docs/adr/INDEX.md`.
3. Colocar comentário âncora (`// ADR-000X: ...`) junto a trechos defensivos críticos.
4. Criar ou atualizar o teste de invariante correspondente em `tests/invariants/adr-00XX-*.test.ts`.
5. Atualizar `src/modules/<dominio>/MODULE.md` e `docs/project-map.json` ao finalizar.

---

## 5. Separação de Modos (Governança no Antigravity)
- **Modo Arquiteto / Auditor (padrão):** somente leitura. Analisa impacto, audita código contra ADRs e propõe plano/prompt sem editar ficheiros.
- **Modo Execução:** ativado apenas após aprovação explícita do responsável pelo projeto.
