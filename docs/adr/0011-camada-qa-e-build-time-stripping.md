# ADR-0011: Camada Isolada de QA, *Impersonation* Real e *Build-Time Stripping*

- **Estado:** Aceite
- **Data:** 2026-12-10
- **Módulos Afetados:** `core` (`src/core/qa/`), `ui` (`AppShell`), `config` (`env.ts`, `vite.config.ts`)

## Contexto
Para validar fluxos reais de RBAC (*ADR-0003*), escalas, PDA, clínica e financeiro em desenvolvimento e testes, a equipa precisa de:
1. Um indicador visual inequívoco de que a instância é um ambiente de teste com dados fictícios;
2. Um seletor *"Ver como"* capaz de alternar para qualquer colaborador ativo (`staff`) do lar atual, sem exigir palavras-passe individuais e sem simular permissões em memória.

Ao mesmo tempo, nenhum código de troca de utilizador ou faixa de QA pode existir no artefacto compilado de produção.

## Decisão
1. **Camada isolada em `src/core/qa/`:** não é criado módulo novo em `src/modules/`; toda a interface e lógica de QA vivem em `src/core/qa/`.
2. **Tripla proteção obrigatória (*fail-closed*):**
   - **Remoção em tempo de build (*build-time stripping*):** `vite.config.ts` define a constante estática `__BUILD_QA_LAYER__` a partir de `BUILD_QA_LAYER === 'true'` (`false` por omissão) e aborta se `APP_ENV=production` com `BUILD_QA_LAYER=true`. `npm run build` força `BUILD_QA_LAYER=false` (eliminando fisicamente `src/core/qa/` e qualquer referência à cookie de QA por *dead-code elimination*); apenas `npm run build:test` ativa `BUILD_QA_LAYER=true`.
   - **Trava de arranque em `src/config/env.ts`:** `APP_ENV=production` com `ENABLE_DEV_AUTH=true` continua a abortar o carregamento do ambiente.
   - **Isolamento de seed e servidor:** `scripts/seed-demo.ts` aborta imediatamente se `APP_ENV === 'production'`. As operações em `src/core/qa/impersonation.ts` exigem `__BUILD_QA_LAYER__ === true`, `APP_ENV !== 'production'`, `ENABLE_DEV_AUTH === true` e sessão `work` válida, devolvendo `403` em qualquer falha.
3. **Sessões reais e auditoria sem alterar `docs/SCHEMA.sql`:**
   - Alternar para outro colaborador (`staff.active = true` na mesma `facility_id`) cria uma sessão real em `staff_sessions` (testando as permissões reais da base), guarda o token original na cookie `HttpOnly` `geras_qa_origin` para restaurar a conta original ao sair (ou ao escolher a conta original / terminar sessão, que revoga e apaga também `geras_qa_origin`), e regista entrada/saída em `audit_log`.
   - A faixa (`EnvBanner`) e a marca d'água (`EnvWatermark`) usam apenas tokens de `src/ui/tokens.css` e ficam ocultas na impressão (`print:hidden`).

## Alternativas Rejeitadas
- **Simular permissões em memória ou usar `if (role === ...)` no cliente:** rejeitado por violar `ADR-0003` e mascarar falhas reais de RBAC/SQL.
- **Alterar `docs/SCHEMA.sql` para guardar `impersonated_by` em `staff_sessions`:** rejeitado para preservar a imutabilidade de `0001_initial.sql` e `docs/SCHEMA.sql` sem criar migração desnecessária só para QA.
- **Flag apenas em runtime sem *build-time stripping*:** rejeitado porque manteria o código de *impersonation* presente no bundle de produção.
