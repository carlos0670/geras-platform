# ADR-0003: RBAC unificado por permissões atómicas (`fail-closed`)
- **Data:** 2026-12-05
- **Estado:** Aceite (substitui validação dupla `allow` vs `role_access` do protótipo `0.5.0`)
- **Módulos afetados:** core, gestao, todos

## Contexto
No protótipo legado, o sistema misturava listas fixas de papéis em código (`allow`) com grants em base de dados (`role_access`) e exceções manuais (`job_function === 'manutencao'`). Botões apareciam na UI mas falhavam no servidor, e falhas de lookup de ator devolviam dados sem filtro (*fail-open*).

## Decisão
Unificar a autorização em **permissões atómicas** (`dominio.recurso.acao`, ver `docs/RBAC.md`). Os 7 perfis iniciais (`admin`, `direcao`, `enfermagem`, `aad`, `rececao`, `financeiro`, `manutencao`) são apenas *templates* de permissões. UI e servidor consultam a mesma lista. O middleware valida sessão + área + permissão **antes** de qualquer escrita e responde sempre `401`/`403` em caso de falha (*fail-closed*).

## Alternativas Rejeitadas (NÃO FAZER)
- ❌ Não verificar `if (actor.role === 'direcao')` ou `if (staff.job_function === 'manutencao')` fora da gestão de templates.
- ❌ Não gravar na base de dados antes de validar área (`work`/`personal`) e permissão.
- ❌ Não devolver dados sem filtro se o ator não for encontrado.
- ❌ Não manter contas `dev-role` ativas apenas por `APP_ENV !== 'production'` (exigir flag explícita `ENABLE_DEV_AUTH=true`).

## Prova no Código (Travas)
- Catálogo: `docs/RBAC.md` e `src/core/rbac/permissions.ts`
- Middleware: `src/core/auth/require-permission.ts`
- Teste de regressão: `tests/invariants/adr-0003-rbac.test.ts`
