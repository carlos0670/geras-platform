# ADR-0011: Camada Isolada de QA, *Impersonation* Real e *Build-Time Stripping*

- **Estado:** Aceite
- **Data:** 2026-12-10
- **Módulos Afetados:** `core` (`src/core/qa/service.ts`, `src/core/qa/impersonation.ts`, `src/core/auth/logout.ts`, `src/core/auth/login.ts`), `ui` (`AppShell`), `config` (`env.ts`, `vite.config.ts`), `scripts` (`run-vite.ts`, `serve-prod.ts`), Docker (`Dockerfile`, `docker-compose.yml`, `.dockerignore`)

## Contexto
Para validar fluxos reais de RBAC (*ADR-0003*), escalas, PDA, clínica e financeiro em desenvolvimento e testes, a equipa precisa de:
1. Um indicador visual inequívoco de que a instância é um ambiente de teste com dados fictícios;
2. Um seletor *"Ver como"* capaz de alternar para qualquer colaborador ativo (`staff`) do lar atual, sem exigir palavras-passe individuais e sem simular permissões em memória.

Ao mesmo tempo, nenhum código de troca de utilizador ou faixa de QA pode existir no artefacto compilado de produção, nem depender de sintaxe POSIX para quem desenvolve em Windows ou Docker.

## Decisão
1. **Camada isolada em `src/core/qa/` com separação cliente/servidor:** não é criado módulo novo em `src/modules/`; toda a lógica de QA vive em `src/core/qa/`. Tal como nos ficheiros `*-fns.ts` dos módulos, [`impersonation.ts`](../../src/core/qa/impersonation.ts) e [`login.ts`](../../src/core/auth/login.ts) exportam **apenas** `createServerFn` e tipos, delegando os helpers puros de servidor para [`src/core/qa/service.ts`](../../src/core/qa/service.ts) e [`src/core/auth/logout.ts`](../../src/core/auth/logout.ts) — impedindo qualquer vazamento de `pg`, `Buffer` ou `env.ts` para o bundle do navegador.
2. **Tripla proteção obrigatória (*fail-closed*):**
   - **Remoção em tempo de build (*build-time stripping*) e blindagem de `.env`:** `vite.config.ts` exporta [`resolveQaBuildConfig`](../../vite.config.ts) e captura `process.env.BUILD_QA_LAYER` **antes** de `loadViteEnv()` para impedir que `BUILD_QA_LAYER=true` num `.env` local vaze para `vite build`. Define a constante estática `__BUILD_QA_LAYER__` (`false` por omissão) e aborta se `APP_ENV=production` vier com `BUILD_QA_LAYER=true`. Os scripts multiplataforma (`build`, `build:test`, `dev:test`) correm via [`scripts/run-vite.ts`](../../scripts/run-vite.ts) sem adicionar dependências externas ao `package.json`.
   - **Trava de arranque em `src/config/env.ts`:** `APP_ENV=production` com `ENABLE_DEV_AUTH=true` continua a abortar o carregamento do ambiente.
   - **Isolamento de seed e servidor:** `scripts/seed-demo.ts` aborta imediatamente se `APP_ENV === 'production'`. As operações em `src/core/qa/service.ts` exigem `__BUILD_QA_LAYER__ === true`, `APP_ENV !== 'production'`, `ENABLE_DEV_AUTH === true` e sessão `work` válida; alvos inativos, inexistentes ou de outro lar devolvem sempre `403` (*ADR-0002*), a seleção da própria conta sem *impersonation* é tratada como *no-op* e `revokeAndAuditRestore` unifica o regresso à conta original.
3. **Empacotamento Docker e servidor de produção:**
   - O [`Dockerfile`](../../Dockerfile) multi-stage declara `ARG BUILD_QA_LAYER=false` e `ENV BUILD_QA_LAYER=$BUILD_QA_LAYER` antes de `RUN npm run build`, garantindo que as imagens de produção eliminam fisicamente `src/core/qa/` e executam apenas `dist/` através de [`scripts/serve-prod.ts`](../../scripts/serve-prod.ts) (`npm run start`).
   - O [`.dockerignore`](../../.dockerignore) exclui `.env` / `.env.*` (mantendo `!.env.example`), `node_modules/`, `dist/`, `.output/`, `.vinxi/`, `.tanstack/`, `var/storage/` e snapshots `*-export.txt`.
   - O [`docker-compose.yml`](../../docker-compose.yml) local configura `BUILD_QA_LAYER: "true"`, `ENABLE_DEV_AUTH: "true"`, lê `.env` via `env_file` e arranca com `npm run dev:test` ligado ao PostgreSQL.
4. **Sessões reais, logout completo e auditoria sem alterar `docs/SCHEMA.sql`:**
   - Alternar para outro colaborador (`staff.active = true` na mesma `facility_id`) cria uma sessão real em `staff_sessions` mesmo sem `password_hash`, guarda o token original na cookie `HttpOnly` `geras_qa_origin`, restaura a conta original pelo botão dedicado ou pelo seletor e regista entrada/saída (`qa.impersonate.start` / `qa.impersonate.stop`) em `audit_log`.
   - [`performWorkLogout`](../../src/core/auth/logout.ts) invocado a partir de [`logoutWork`](../../src/core/auth/login.ts) sob `__BUILD_QA_LAYER__` revoga também a sessão associada a `geras_qa_origin` em `staff_sessions` e limpa a cookie com `maxAge: 0`; no build de produção, o bloco e a string `geras_qa_origin` são eliminados fisicamente.
   - A faixa (`EnvBanner`) e a marca d'água (`EnvWatermark`) usam apenas tokens de `src/ui/tokens.css` (incluindo alertas com `bg-danger-subtle` e `text-danger`) e ficam ocultas na impressão (`print:hidden`).

## Alternativas Rejeitadas
- **Simular permissões em memória ou usar `if (role === ...)` no cliente:** rejeitado por violar `ADR-0003` e mascarar falhas reais de RBAC/SQL.
- **Instalar `cross-env` no `package.json`:** rejeitado para não alargar a lista fechada de dependências auditada em `scripts/check-boundaries.ts`; substituído por `scripts/run-vite.ts`.
- **Alterar `docs/SCHEMA.sql` para guardar `impersonated_by` em `staff_sessions`:** rejeitado para preservar a imutabilidade de `0001_initial.sql` e `docs/SCHEMA.sql` sem criar migração desnecessária só para QA.
- **Flag apenas em runtime sem *build-time stripping*:** rejeitado porque manteria o código de *impersonation* presente no bundle de produção.
