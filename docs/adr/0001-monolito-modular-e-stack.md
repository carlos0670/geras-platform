# ADR-0001: Monólito Modular com rotas reais e stack consolidada
- **Data:** 2026-12-05
- **Estado:** Aceite (substitui o painel único `/` e `getWorkspace` do protótipo `0.5.0`)
- **Módulos afetados:** todos

## Contexto
No protótipo legado (`0.5.0`), 14 vistas partilhavam a rota `/`, `server.ts` acumulava ~3400 linhas e cada mutação recarregava 22 tabelas via `getWorkspace`. Além disso, `kysely` e `zod` estavam no `package.json` sem uso real.

## Decisão
Adotar um **Monólito Modular** em **React 19 + TanStack Start + Tailwind CSS 4 + PostgreSQL (`pg`) + Zod** com 7 domínios independentes em `src/modules/<dominio>/`, rotas reais por módulo e validação Zod obrigatória na fronteira. Um módulo só comunica com outro via `service.ts` público.

## Alternativas Rejeitadas (NÃO FAZER)
- ❌ Não criar um endpoint agregador global tipo `getWorkspace` que carrega tabelas de múltiplos módulos a cada clique.
- ❌ Não permitir que `src/modules/A` importe `repo.ts` de `src/modules/B`.
- ❌ Não instalar bibliotecas (ORM/SDK) sem uso efetivo nem manter validações manuais fora do Zod.
- ❌ Não colocar `v2` no nome de rotas, cookies ou pastas de código (usar SemVer nas releases).

## Prova no Código (Travas)
- Fronteira de módulos: `scripts/check-boundaries.ts`
- Validação de env e entrada: `src/config/env.ts` + wrappers de Server Function com Zod
- Teste de regressão: `tests/invariants/adr-0001-boundaries.test.ts`
