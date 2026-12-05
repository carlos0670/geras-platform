# ADR-0002: Isolamento estrito multi-tenant por `facility_id`
- **Data:** 2026-12-05
- **Estado:** Aceite (substitui uso misto de `user_id` e fallback de facility do protótipo `0.5.0`)
- **Módulos afetados:** core, gestao, todos

## Contexto
No protótipo legado, as tabelas usavam `user_id` como identificador de lar e o endpoint do quiosque PDA caía na primeira linha de `facilities` (ou `DEV_USER_ID`) quando não havia sessão de painel, criando risco grave de mistura de dados entre lares.

## Decisão
Toda entidade de negócio carrega `facility_id UUID NOT NULL REFERENCES facilities(id)`. O `facility_id` é sempre extraído do contexto autenticado (cookie de sessão ou token do aparelho autorizado), nunca aceite cegamente do body do cliente.

## Alternativas Rejeitadas (NÃO FAZER)
- ❌ Não usar `SELECT id FROM facilities LIMIT 1` como fallback em nenhum endpoint (incluindo PDA e webhooks).
- ❌ Não usar `user_id` como chave de tenant.
- ❌ Não executar query de leitura ou escrita sem predicado `facility_id = $1`.

## Prova no Código (Travas)
- Schema: `docs/SCHEMA.sql` (`facility_id NOT NULL` + índices compostos)
- Contexto de sessão: `src/core/auth/session-middleware.ts`
- Teste de regressão: `tests/invariants/adr-0002-tenant-isolation.test.ts`
