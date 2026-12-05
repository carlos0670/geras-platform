# Plano de execução — Fase 0 do G.E.R.A.S. (0.1.0)

Aprovado pelo Carlos da Silva em 2026-12-05 para as fatias 1 a 8. D1, D2 e D3 ficaram fechadas na secção 7. Cada fatia de código só começa com uma ordem explícita. Se este plano e um ADR divergirem, vale o ADR: para-se e pergunta-se.

---

## 1. Veredito

O texto de `docs/ANTIGRAVITY_PROMPT.md` é um bom briefing de planeamento e um mau prompt único de implementação.

O kit já separa os papéis. Esse prompt abre uma sala de arquitetura no Antigravity, em leitura, até alguém dizer «Pode executar» ou pedir um prompt para levar ao Cursor (`AGENTS.md` §5 e o próprio prompt, regra 1). Colado no Cursor como única instrução, faz uma de duas coisas: o agente fica parado em modo auditor, ou, depois de «pode executar» sem corte, tenta materializar os 7 domínios, o schema, o RBAC, a cripto e os testes no mesmo passo. É assim que o repositório fica sujo e a Fase 0 ganha bugs de fundação.

O Cursor fica mais limpo com o `AGENTS.md` na raiz (os documentos mandam qualquer agente, incluindo o Cursor, lê-lo antes de editar) e com as fatias deste plano, uma por sessão. Nenhum ficheiro do kit menciona `.cursor/rules` nem `.cursorrules`. Não os criar.

---

## 2. O que o kit exige para a Fase 0 (0.1.0)

`AGENTS.md` chama `0.1.0+` à fase de construção e `1.0.0` à primeira produção. `docs/ARQUITETURA.md` e `docs/project-map.json` descrevem o alvo dessa fase: monólito modular, 7 domínios, schema completo. O pacote em si não traz aplicação. Traz a constituição, os ADRs, o SQL, o RBAC, o contrato visual, o modelo de `MODULE.md`, o mapa, `src/config/theme.config.ts` e `src/ui/tokens.css`.

A Fase 0 deste plano é a fundação que os ADRs apontam como prova no código. Não é a entrega dos ecrãs. Os casos de uso (clínica, PDA, receção, RH, financeiro, configuração do lar) continuam no alvo `0.1.0`, em planos posteriores, cada um aprovado à parte.

### 2.1 Stack fechada

`AGENTS.md` §1 e ADR-0001:

- React 19, TanStack Start, Tailwind CSS 4, PostgreSQL via `pg`, Zod, TypeScript `strict`.
- PostgreSQL 16+ (`docs/SCHEMA.sql`, cabeçalho).
- `lucide-react` como única família de ícones (`docs/UI_STANDARDS.md` §2).
- IBM Plex Sans nos pesos 400, 500, 600 e 700 (`docs/UI_STANDARDS.md` §2).
- Proibido ORM ou query builder (Kysely, Prisma e equivalentes) e SDK sem ADR. O ADR-0001 recusa bibliotecas instaladas sem uso. O protótipo `0.5.0` já teve esse problema.

### 2.2 Árvore que a fundação tem de respeitar

`docs/ARQUITETURA.md` §2:

```text
src/config/     env validado com Zod, theme.config.ts
src/core/       db, auth, rbac, audit, storage, crypto
src/ui/         tokens.css e os componentes canónicos
src/modules/    gestao, estrutura, clinica, pda, rececao, rh, financeiro
```

Dentro de cada módulo, os ficheiros nomeados são `MODULE.md`, `schemas.ts`, `rules.ts`, `repo.ts`, `service.ts`, `routes/`, `components/`. O modelo está em `docs/MODULE_TEMPLATE.md` (menos de 100 linhas). O mapa de tabelas, rotas e ADRs por módulo está em `docs/project-map.json`.

Os ADRs nomeiam caminhos concretos. Estes ganham ao comentário genérico da árvore:

| Peça | Caminho no ADR |
| :--- | :--- |
| Env | `src/config/env.ts` (ADR-0001) |
| Sessão | `src/core/auth/session-middleware.ts` (ADR-0002) |
| Permissão | `src/core/auth/require-permission.ts` e `src/core/rbac/permissions.ts` (ADR-0003) |
| Segredos | `src/core/crypto/secrets.ts` (ADR-0005) |
| Fronteira | `scripts/check-boundaries.ts` (ADR-0001) |

Não criar `src/core/middleware/` em paralelo com `src/core/auth/`. Não criar `src/core/scheduler/` nesta fase: o agendador está na visão (`docs/ARQUITETURA.md` §1) e as rotinas são de domínio.

### 2.3 Schema, sem reescrita

`docs/SCHEMA.sql` é a migração `0001_initial.sql`: extensão `pgcrypto`, 59 tabelas, `facility_id` nas tabelas de domínio, dinheiro em `BIGINT` `_cents`, IVA em basis points, tempos em `TIMESTAMPTZ`. A Fase 0 aplica esse ficheiro. Não o «melhora».

Há uma tensão para não resolver aqui. O ADR-0002 exige `facility_id NOT NULL` nas entidades de negócio. Em `webhook_inbound_queue` a coluna existe e aceita NULL (`docs/SCHEMA.sql`). A Fase 0 segue o SQL. Alterar a coluna exige ADR novo (`AGENTS.md` §4). O mesmo vale para qualquer FK composta que o SQL não declara.

### 2.4 Regras que a fundação já tem de tornar verdadeiras

- Fronteira: um módulo não importa `repo.ts` de outro. Comunicação por `service.ts` ou `types.ts` (`AGENTS.md` §3, ADR-0001).
- Tenant: `facility_id` vem da sessão ou do aparelho autorizado, nunca de `SELECT ... FROM facilities LIMIT 1` nem do body (ADR-0002).
- RBAC: uma permissão atómica `dominio.recurso.acao`, catálogo em `docs/RBAC.md` (54 permissões, 7 perfis-template). Falha de sessão, área ou permissão devolve 401 ou 403. Sem `if (role === ...)` e sem `job_function` (`AGENTS.md` §3, ADR-0003).
- `ENABLE_DEV_AUTH` só conta se for `true` e o ambiente não for de produção. Não chega `APP_ENV !== 'production'`. Sem `switchBadge` (`docs/ARQUITETURA.md` §4.1, ADR-0003).
- Senha: mínimo 8 caracteres com maiúscula, minúscula, número e símbolo; hash `scrypt`; 5 falhas bloqueiam a conta 15 minutos. O último `admin` ativo não é desativado nem perde o privilégio (`docs/ARQUITETURA.md` §4.1). `password_hash` pode ficar NULL até ao link (`docs/SCHEMA.sql`, `staff_logins` e `password_links`).
- Sessão: 20 minutos deslizantes no painel (coluna `desktop_idle_minutes`, omissão 20) e 5 minutos fixos no PDA (`pda_idle_minutes`). O PDA em si não se constrói agora; a função de TTL fica no núcleo para os dois valores não se misturarem depois. Áreas da sessão: `work`, `personal`, `pda`.
- Transação SQL à volta de operações com vários efeitos (ADR-0004). Na Fase 0 existe a primitiva `BEGIN/COMMIT` com rollback. Não existem `approveVacation`, `confirmShiftSwap` nem `editScaleCell`.
- Dinheiro inteiro; proibido `DELETE` de fatura emitida, pagamento, movimento de stock ou folha fechada (ADR-0005). Na Fase 0 isto é trava de schema e de revisão, não o módulo financeiro.
- Segredos de integração: AES-256-GCM, colunas `secrets_ciphertext`, `secrets_iv`, `secrets_auth_tag`, `secrets_hint` com os últimos 4 caracteres. A UI não recebe a chave (`AGENTS.md` §3, ADR-0005).
- Storage: interface `put`, `get`, `delete`, `getSignedUrl`, arranque em `STORAGE_DRIVER=local` (`docs/ARQUITETURA.md` §1). Sem SDK S3/R2.
- Testes de invariante nos caminhos que os ADRs nomeiam: `tests/invariants/adr-0001-boundaries.test.ts` até `adr-0007-timesheet-cutoff.test.ts`.
- Protocolo de mudança (`AGENTS.md` §4): não apagar ADRs; comentário âncora `// ADR-000X` nos trechos defensivos; ao fechar uma fatia, `MODULE.md` e `docs/project-map.json` continuam alinhados. A Fase 0 não precisa de ADR novo se seguir os sete.

### 2.5 O que a Fase 0 não constrói

Ecrãs e fluxos de `docs/ARQUITETURA.md` §3 e §4: visão geral, clínica, receção, instalações, RH, financeiro, configuração do lar, `/pessoal`, `/pda`, `/pda-kiosk`, `/ponto-kiosk`. Também ficam de fora o scheduler, adapters fiscal e de pagamento, fila WhatsApp em runtime, IndexedDB, PIN de quiosque e qualquer dado de demonstração (utentes, quartos, escalas, faturas).

O único ecrã é o de login, porque `docs/UI_STANDARDS.md` §4 define o layout e sem ele a sessão não se prova. Os atalhos de quiosque desse ecrã não se ligam a rotas.

### 2.6 Prova por ADR, cortada à fundação

| ADR | O que a Fase 0 torna verdadeiro | O que o ADR também nomeia e fica para o domínio |
| :--- | :--- | :--- |
| 0001 | `env.ts`, `scripts/check-boundaries.ts`, teste de fronteira, sem `getWorkspace` | rotas reais dos 7 domínios |
| 0002 | migração fiel; `facility_id` só da sessão; teste | queries de negócio |
| 0003 | catálogo das 54 permissões; middleware 401/403; teste | ecrã de perfis |
| 0004 | helper de transação com rollback; CHECKs do schema no teste | `approveVacation`, `rescheduleVacation`, `confirmShiftSwap`, `editScaleCell` |
| 0005 | `secrets.ts` com AES-256-GCM; teste de `_cents` / `_bps` e de não devolver chave | `FiscalAdapter`, `PaymentGatewayAdapter`, ecrãs |
| 0006 | teste estático do índice `(facility_id, client_event_uuid)` e de `UNIQUE (provider, external_id)` | quiosque, IndexedDB, webhooks HTTP |
| 0007 | teste do default `payroll_cutoff_day = 20` e dos CHECKs de estado no SQL | `computePayrollWindow`, `detectOvertime`, `closeTimesheet` |

Escrever já o teste comportamental de férias, PDA ou fecho obrigaria o agente a implementar o serviço para o teste passar. Esses testes entram na fatia do domínio, no ficheiro que o ADR já nomeou.

---

## 3. Onde o prompt coincide com os documentos e onde deriva

Prompt avaliado: o bloco de `docs/ANTIGRAVITY_PROMPT.md`.

### 3.1 Coincide

- Manda tratar como fonte da verdade `AGENTS.md`, `docs/ARQUITETURA.md`, `docs/adr/INDEX.md`, `docs/SCHEMA.sql`, `docs/RBAC.md` e `docs/UI_STANDARDS.md`. É a ordem de `AGENTS.md` §2.
- Modo arquiteto por omissão e execução só com ordem explícita. É o `AGENTS.md` §5.
- Os exemplos de regressão batem certo com alternativas rejeitadas: `getWorkspace` (ADR-0001), validação dupla `allow` / `role_access` (ADR-0003), PIN global no PDA (ADR-0006), férias sem transação única (ADR-0004), `DELETE` em fatura emitida (ADR-0005).
- A auditoria pede fronteira de `repo.ts`, `facility_id`, Zod, permissão atómica, transação, `tests/invariants/`, `MODULE.md` e `docs/project-map.json`. É o `AGENTS.md` §4.
- Não manda apagar ADRs.

A lista inicial do prompt não cita `docs/MODULE_TEMPLATE.md`, `src/ui/tokens.css` nem `src/config/theme.config.ts`. A auditoria também não cita o template. Não é contradição: esses ficheiros entram pelo `AGENTS.md` §2 quando se cria módulo ou ecrã. Uma sessão de Cursor que só cole o prompt pode não os abrir.

### 3.2 Bibliotecas

O prompt não nomeia a stack e não repete a proibição de ORM. Também não acrescenta bibliotecas: não há sobrealcance escrito. O risco é o silêncio. Numa execução única, o agente preenche o vazio com Prisma, Drizzle, Kysely, Better Auth, Lucia, bcrypt, JWT, SDK da AWS, kit de UI ou Vitest e Jest ao mesmo tempo.

O que os documentos permitem no fim da Fase 0:

- `react` e `react-dom` (19), mais os pacotes de TanStack Start e do plugin Vite que o scaffold oficial exigir para a app arrancar.
- `tailwindcss` 4 e o plugin Vite correspondente.
- `pg`, `zod`, `lucide-react` (este só na fatia 7).
- `typescript` e os `@types` que esses pacotes exigem.
- Um carregador de TypeScript para scripts, só se o scaffold não trouxer nenhum.
- `@fontsource/ibm-plex-sans`, só na fatia 7, limitado aos pesos pedidos. É o que permite cumprir `docs/UI_STANDARDS.md` §2 sem CDN.

Tudo o resto espera por ADR. Em particular: sem Prisma, Kysely, Drizzle, Knex, Sequelize, TypeORM, Better Auth, Lucia, NextAuth, bcrypt, `jsonwebtoken`, SDK AWS/Stripe/WhatsApp, Ant Design, MUI, shadcn, React Hook Form, axios, date-fns. A sessão guarda um token opaco e a base guarda `token_hash` (`docs/SCHEMA.sql`, `staff_sessions`). JWT seria outro desenho.

### 3.3 Pastas

O prompt não descreve a árvore e não inventa pastas. Também não impede o scaffold do TanStack Start de criar uma segunda árvore (`src/routes/clinica.tsx`, `components/` soltos, `server.ts` monolítico, pasta `v2`). O ADR-0001 recusa `v2` em rotas, cookies e pastas, e recusa o `server.ts` de ~3400 linhas do protótipo.

Regra para todas as fatias: o sítio de rotas que o TanStack Start exigir fica com o root, o redirect e, na fatia 7, o login. Cada ficheiro desse sítio só compõe `src/ui` e chama `src/core`. Páginas de domínio, quando um dia existirem, vivem em `src/modules/<dominio>/routes` e o ficheiro do framework limita-se a montá-las.

### 3.4 Auth

O prompt fala de permissões na auditoria e não descreve senha, scrypt, bloqueio, TTL, áreas nem cookie. Não contradiz `docs/ARQUITETURA.md` §4.1 nem o ADR-0003. Não chega para implementar. O bug típico de um prompt único é fail-open: ator em falta devolve dados, botão baseado em `role`, conta de desenvolvimento ativa só porque o ambiente não é produção, ou `switchBadge`.

### 3.5 Cripto

O prompt não menciona cifra. Os documentos exigem AES-256-GCM em `src/core/crypto/secrets.ts`, com a chave fora da base e fora da UI (ADR-0005, `docs/SCHEMA.sql`). `crypto` do Node chega. Uma biblioteca de cifra extra, ou gravar o segredo em `config_public_json`, é deriva.

### 3.6 Testes

O prompt manda a auditoria verificar `tests/invariants/`. Não manda criar esses ficheiros por fatia, nem separa o teste de schema do teste que exige `src/modules/rh/service.ts`. Usado como prompt de implementação, ou não cria testes (modo auditor), ou pede os sete testes comportamentais juntos com os ecrãs.

O kit não nomeia o runner. Ver decisão D1.

---

## 4. Como pedir cada fatia no Cursor

Uma sessão, uma fatia, um commit. O ramo e o repositório cria-os o Carlos quando aprovar a fatia 1. Este plano não os cria.

Texto-base, trocando só o número:

```text
Lê AGENTS.md e docs/adr/INDEX.md antes de editar.
Executa somente a fatia N de docs/fase-0-plano.md.
Se o plano e um ADR divergirem, para e segue o ADR.
Não avances para a fatia seguinte.
Não cries ecrãs de módulos de negócio.
Não instales dependências fora da lista dessa fatia.
Não reescrevas docs/SCHEMA.sql nem os ADRs.
Para quando o "feito quando" da fatia for verdadeiro.
```

O `docs/ANTIGRAVITY_PROMPT.md` mantém-se no repositório como prompt da sala de arquitetura. Não é o texto desta sessão.

---

## 5. Fatias

Ordem fixa. Aprovar pelo número.

| Fatia | Conteúdo | Depende de |
| :--- | :--- | :--- |
| 1 | Setup do projeto | D1 |
| 2 | Migração e seed mínimo | 1, D2, D3 |
| 3 | Esqueleto modular e `MODULE.md` | 1 |
| 4 | Env, base de dados, transação | 2 |
| 5 | Segredos, auditoria, storage | 4 |
| 6 | RBAC e autenticação | 4, 5 |
| 7 | Design system | 1, 6 |
| 8 | Travas e testes de invariante | 1–7 |

A fatia 3 não precisa da base. Mesmo assim vai a seguir à 2, para haver um único fio de revisão.

### Fatia 1 — Setup do projeto

**Objetivo.** Repositório com o kit copiado sem alterações de conteúdo, app TanStack Start a arrancar, TypeScript `strict`, e uma página em branco que carrega `src/ui/tokens.css`.

**Ficheiros.**

- Copiar para a raiz, sem editar o conteúdo: `AGENTS.md`, `docs/adr/` (índice e os sete ADRs), `docs/ARQUITETURA.md`, `docs/SCHEMA.sql`, `docs/RBAC.md`, `docs/UI_STANDARDS.md`, `docs/MODULE_TEMPLATE.md`, `docs/project-map.json`, `docs/ANTIGRAVITY_PROMPT.md`, `src/config/theme.config.ts`, `src/ui/tokens.css`.
- Copiar este plano para `docs/fase-0-plano.md` do repositório.
- Ficheiros de projeto que o scaffold exigir (`package.json`, lockfile, `tsconfig.json`, config do Vite/Start).
- `src/config/env.ts` pode esperar pela fatia 4. Na fatia 1 a app ainda não liga à base.
- `.gitignore` com `.env`, `node_modules` e a pasta local de storage.
- `README.md` curto: instalar, `typecheck`, ponteiro para `AGENTS.md`. Sem repetir a arquitetura.
- Apagar exemplos que o scaffold gere (rotas demo, componentes de amostra).

**Feito quando.**

- `typecheck` passa em `strict`.
- A página em branco usa o fundo `paper` do token, sem cor Tailwind crua.
- `package.json` só tem dependências da lista do §3.2, ainda sem `lucide-react` e sem fontsource.
- Não há pasta `v2`, nem `getWorkspace`, nem ORM.
- Um único gestor de pacotes: npm, um lockfile. A versão de Node usada fica em `engines`.
- Se o scaffold já trouxer um runner de testes, fica esse (decisão D1) e não se instala um segundo.

**Ainda não.** Módulos, SQL, núcleo, componentes visuais, login, CI, Docker, ESLint, Prettier, Husky, Storybook.

### Fatia 2 — Migração e seed mínimo

**Objetivo.** Base vazia fica igual a `docs/SCHEMA.sql`, mais um lar, os sete perfis e um administrador sem senha no git.

**Ficheiros.**

- `db/migrations/0001_initial.sql` — cópia byte a byte de `docs/SCHEMA.sql`. O cabeçalho do SQL já chama o ficheiro `0001_initial.sql`. A pasta `db/migrations/` é a proposta da decisão D3; o conteúdo não se reescreve.
- `db/seed/0001_minimo.sql` — só `INSERT`.
- `scripts/migrate.ts` e `scripts/seed.ts` — usam `pg`. Sem framework de migração.
- `.env.example` com variáveis vazias (nomes fechados na fatia 4; aqui basta `DATABASE_URL`).

O runner não cria tabela `schema_migrations`: isso divergiria do SQL canónico. Aplica o `0001` só quando `facilities` ainda não existe. Segunda execução não volta a aplicar. O seed recusa correr se já existir uma facility.

**Seed mínimo, e mais nada.**

- Uma `facilities` com o nome `G.E.R.A.S.` (o default de `src/config/theme.config.ts`) e as cores default que o SQL já traz. UUIDs fixos, para os testes não dependerem da ordem.
- Uma `facility_settings` a deixar os defaults do SQL (sessão 20/5, corte de folha 20, tolerância 10, modo SOAP `formal`).
- Sete `roles` com os códigos de `docs/RBAC.md` §1: `admin`, `direcao`, `enfermagem`, `aad`, `rececao`, `financeiro`, `manutencao`.
- `role_permissions`: uma linha por cada ✓ da matriz (159). Células `—` não entram. As duas células ⚙ de `rh.overtime.approve` (Direção e Financeiro) seguem a decisão D2. Recomendação: não entram, fail-closed; só o `admin` nasce com essa permissão.
- Um `staff` administrador ativo e um `staff_logins` com `username` `admin`, `password_hash` NULL, `work_access` true, `personal_access` true. Sem palavra-passe, sem e-mail de uma pessoa real, sem NIF.
- Sem pisos, utentes, escalas, feriados, integrações ou stock.

A primeira senha nasce fora do git: um comando local cria `password_links` (`purpose = initial_setup`), guarda `token_hash` e mostra o token uma vez. Isso pode ficar no script de seed com uma flag explícita, desde que o token não seja escrito num ficheiro commitado.

**Feito quando.**

- `diff` entre `docs/SCHEMA.sql` e `db/migrations/0001_initial.sql` está vazio.
- Num PostgreSQL 16+ vazio, migrar cria as 59 tabelas; migrar outra vez não falha e não duplica.
- O seed deixa 1 facility, 1 settings, 7 roles, 159 grants (ou 161 se D2 for ao contrário), 1 staff, 1 login com hash NULL.
- Não há `ALTER` no seed.

**Ainda não.** Queries de domínio, ecrãs, utentes de demonstração, Docker Compose.

### Fatia 3 — Esqueleto modular e MODULE.md

**Objetivo.** Os sete módulos existem como contrato, com pastas vazias de ecrã, e o mapa continua a bater certo com os `MODULE.md`.

**Ficheiros.** Para cada id de `docs/project-map.json` (`gestao`, `estrutura`, `clinica`, `pda`, `rececao`, `rh`, `financeiro`):

- `src/modules/<id>/MODULE.md` a partir de `docs/MODULE_TEMPLATE.md`, com as tabelas, os ADRs e o `conecta_com` do JSON. Secção de serviço público: nenhuma função exportada nesta fase. Menos de 100 linhas.
- `schemas.ts`, `rules.ts`, `repo.ts`, `service.ts` com export vazio e um comentário de que a escrita ainda não existe.
- `routes/` e `components/` sem páginas. Um `.gitkeep` chega.
- `pda` declara zero tabelas próprias, como no mapa.

Quem escreve na base nesta fase é só `src/core`, nas fatias 4–6. `repo.ts` dos módulos fica sem SQL para não haver dois escritores das mesmas tabelas (`staff_logins` e `staff_sessions` estão no mapa do RH; a prova do ADR-0002 está em `src/core/auth`). Os `MODULE.md` de `rh` e `gestao` dizem isto em duas frases. `audit_log` e `facility_integrations` seguem o mesmo critério: o núcleo escreve o mecanismo; o ecrã de gestão fica para depois.

**Feito quando.**

- Os sete `MODULE.md` listam as mesmas tabelas que `docs/project-map.json`.
- Nenhum ficheiro em `src/modules/A` importa `src/modules/B`.
- `docs/project-map.json` não foi reescrito.
- Não há rotas `/clinica`, `/rh`, `/financeiro`, `/rececao`, `/estrutura`, `/configuracao`, `/visao-geral`, `/pda`, `/pessoal`.

**Ainda não.** Regras de negócio, Zod de domínio, SQL de módulo, componentes de ecrã.

### Fatia 4 — Env, base de dados, transação

**Objetivo.** A app só arranca com ambiente válido, e toda a escrita com vários efeitos passa por uma transação que faz rollback.

**Ficheiros.**

- `src/config/env.ts` (ADR-0001), schema Zod. Nomes:
  - `DATABASE_URL` — o kit não nomeia a variável; este é o nome proposto.
  - `APP_ENV`: `development` | `test` | `production`. O ADR-0003 cita `APP_ENV` como insuficiente para abrir o modo dev.
  - `ENABLE_DEV_AUTH`: só a string `true` conta, e só se `APP_ENV` não for `production`. Omissão: falso. Nesta fase nenhum login lê a flag para saltar a senha.
  - `STORAGE_DRIVER`: `local` | `s3` | `r2`, omissão `local`.
  - `STORAGE_LOCAL_DIR`: pasta fora do git.
  - `SECRETS_MASTER_KEY`: 32 bytes em base64. Uso na fatia 5.
- `src/core/db/`: pool `pg` e `withTransaction` (`BEGIN` / `COMMIT`, `ROLLBACK` se a função lançar).
- Comentários âncora `// ADR-0002` e `// ADR-0004` nos pontos defensivos.

O helper de query da Fase 0 exige `facilityId` vindo do contexto. Não aceita um id solto no body. `facilities` é a raiz do tenant e é a exceção de leitura na autenticação (resolver a facility da sessão já validada, nunca `LIMIT 1`).

**Feito quando.**

- App recusa arrancar sem `DATABASE_URL` ou com `ENABLE_DEV_AUTH=true` em `production`.
- Um teste manual ou script mostra rollback: inserir dentro da transação, lançar, confirmar que a linha não ficou.
- `STORAGE_DRIVER=s3` ou `r2` não cai em silêncio para disco local: a fatia 5 faz o driver lançar. O env já aceita o valor para não se inventar um quarto nome.

**Ainda não.** Repositórios de domínio, ecrãs, S3, R2.

### Fatia 5 — Segredos, auditoria, storage

**Objetivo.** Três mecanismos de núcleo, sem ecrã de configuração.

**Ficheiros.**

- `src/core/crypto/secrets.ts` (ADR-0005). AES-256-GCM com `crypto` do Node. Entrada: bytes da chave de `SECRETS_MASTER_KEY`. Saída alinhada com as colunas `secrets_ciphertext`, `secrets_iv`, `secrets_auth_tag` e `secrets_hint` (últimos 4 caracteres). Função de leitura para a UI devolve o hint e os metadados públicos, nunca o claro e nunca a chave. Sem biblioteca extra.
- `src/core/audit/`: `writeAudit` só dentro de uma transação já aberta, com `facility_id` obrigatório. Escreve `audit_log`. Não há ecrã `config.audit.view`.
- `src/core/storage/`: interface `put`, `get`, `delete`, `getSignedUrl`. Driver `local` lê e escreve em `STORAGE_LOCAL_DIR`. `getSignedUrl` assina um URL com a chave-mestra e um propósito `storage`, sem tabela nova. Não há rota HTTP de download nesta fase. Drivers `s3` e `r2` lançam erro explícito de adapter em falta, sem SDK.

**Feito quando.**

- Roundtrip de cifra: decifrar devolve o original; o objeto «para a UI» não contém o claro nem a chave.
- `writeAudit` fora de transação falha.
- `put`/`get`/`delete` num diretório temporário passam; `s3` não grava em local.

**Ainda não.** Ecrã de integrações, WhatsApp, gateway, fiscal, upload de logo, rota pública de ficheiros.

### Fatia 6 — RBAC e autenticação

**Objetivo.** Sessão fail-closed e catálogo único, iguais na base e no código. Sem ecrã ainda (o login visual é a fatia 7).

**Ficheiros.**

- `src/core/rbac/permissions.ts` — as 54 strings de `docs/RBAC.md` §2 e os sete códigos de perfil. O seed tem de usar as mesmas strings. A fatia 8 compara este ficheiro, o seed e o markdown.
- `src/core/auth/require-permission.ts` (ADR-0003) — valida sessão, área (`work` | `personal` | `pda`) e uma permissão antes de qualquer escrita. Sem sessão: 401. Sem área ou sem permissão: 403. Ator em falta: 401 ou 403, nunca dados sem filtro.
- `src/core/auth/session-middleware.ts` (ADR-0002) — cookie opaco httpOnly; a base guarda `token_hash`, não o token. `facility_id` sai da sessão. TTL por `sessionTtl(area, settings)`: painel deslizante com `desktop_idle_minutes`; área `pda` fixa com `pda_idle_minutes`, mesmo que o ecrã PDA não exista.
- Senha com `crypto.scrypt` do Node (parâmetros por omissão do runtime), sal em `password_salt`. Política de `docs/ARQUITETURA.md` §4.1. Cinco falhas: `locked_until` a 15 minutos em `staff_logins`.
- Guarda do último admin: função pura que recusa desativar o último `admin` ativo ou retirar-lhe o perfil `admin` (`docs/ARQUITETURA.md` §4.1). Sem ecrã de colaboradores; a função fica testada.
- Comentários `// ADR-0003` nos ramos de recusa. Nenhum `role ===` e nenhum `job_function ===`. A flag `ENABLE_DEV_AUTH` não cria sessão.

**Feito quando.**

- Pedido sem cookie válido → 401.
- Sessão sem a permissão pedida → 403, e a base não foi escrita.
- Senha fraca recusada; senha boa verifica com scrypt.
- Após 5 falhas, a conta não autentica durante o bloqueio.
- Não existe função que abra sessão a partir de um nome de perfil.
- O cookie e o `token_hash` são valores diferentes.

**Ainda não.** Página de login, `/pessoal`, PIN de PDA, gestão de perfis, quiosque, `switchBadge`.

### Fatia 7 — Design system (`src/ui`)

**Objetivo.** O contrato visual de `docs/UI_STANDARDS.md` em componentes, mais o ecrã de login que chama a fatia 6. Tema claro fixo. White-label preparado pelos tokens, sem ecrã de configuração do lar.

**Ficheiros.**

- Manter `src/ui/tokens.css` e `src/config/theme.config.ts` como no kit. `applyFacilityTheme` é a via de sobrescrita; na Fase 0 aplica os defaults.
- Componentes em `src/ui/`: `Btn`, `Field`, `DataTable`, `StatusBadge`, `Sheet`, `Notice`, `AppShell`, `PineLogo`. Alturas, raios, z-index e densidades (`standard` / `compact`) como nas secções 3 e 5 de `docs/UI_STANDARDS.md`.
- `StatusBadge` cobre o mapa semântico da §5 (sucesso, aviso, perigo, marca, neutro).
- `AppShell`: sidebar `w-64`, contentor `max-w-7xl`, topbar `h-14`. A lista de navegação vem de um mapa estático com as rotas oficiais de `docs/ARQUITETURA.md` §3 (`/visao-geral`, `/clinica`, `/rececao`, `/estrutura`, `/rh`, `/financeiro`, `/configuracao`). Nenhuma dessas rotas é registada. Itens sem rota não navegam. Atalho PDA e avatar de `/pessoal` ficam por registar.
- Login no caminho proposto `/login` (o kit descreve o ecrã e não o URL): grelha `lg:grid-cols-[1.1fr_0.9fr]`, painel `bg-pine`, formulário `max-w-md`, componentes canónicos. `/` redireciona para `/login`. Sem links funcionais para quiosque ou ponto.
- IBM Plex Sans 400/500/600/700 via `@fontsource/ibm-plex-sans`. Ícones só `lucide-react`, nos tamanhos da §2.
- Números, horas e dinheiro com `tabular-nums` onde o componente já mostra valor. Sem dados de faturação reais.

**Feito quando.**

- Login com a conta do seed (depois do link de senha) abre sessão `work` e mostra o shell vazio.
- Credencial errada mostra `Notice` ou toast, com 401, sem shell de dados.
- Pesquisa no código de `src/ui` e do login não encontra classes cruas do tipo `bg-red-800`, `text-emerald-500`, `bg-amber-500`.
- `DataTable` e `StatusBadge` renderizam com os tokens, sem linhas de negócio.

**Ainda não.** Qualquer submenu de domínio, modo PDA, página pessoal, white-label editável, tema escuro.

### Fatia 8 — Travas e testes de invariante

**Objetivo.** Os desvios que um prompt único deixaria passar ficam a falhar o `npm test` e o script de fronteira.

**Ficheiros.**

- `scripts/check-boundaries.ts` (ADR-0001). Falha se:
  - `src/modules/A` importa `repo.ts` de `src/modules/B`;
  - aparece `getWorkspace`;
  - `package.json` tem dependência fora da lista do §3.2;
  - há cor Tailwind crua nos componentes (lista de `docs/UI_STANDARDS.md` §1);
  - há `role ===` ou `job_function ===` em `src/` fora de um comentário que aponte o seed de templates.
- `tests/invariants/adr-0001-boundaries.test.ts` — corre o script e confirma que o esqueleto passa.
- `tests/invariants/adr-0002-tenant-isolation.test.ts` — toda a `CREATE TABLE` excepto `facilities` tem `facility_id`; todas essas excepto `webhook_inbound_queue` declaram `NOT NULL`; o helper recusa query de domínio sem `facilityId`; o texto `LIMIT 1` sobre `facilities` não existe em `src/`.
- `tests/invariants/adr-0003-rbac.test.ts` — as 54 permissões e os 7 perfis coincidem entre `permissions.ts`, o seed e `docs/RBAC.md`; 401/403 como na fatia 6; `ENABLE_DEV_AUTH` omisso não abre sessão; último admin não cai.
- `tests/invariants/adr-0004-rh-transactions.test.ts` — rollback do helper; CHECKs de `vacation_requests`, `shift_swaps` e `scale_cells` presentes no SQL. Não importa `src/modules/rh/service.ts`.
- `tests/invariants/adr-0005-financial-immutability.test.ts` — colunas de dinheiro no SQL são `BIGINT` com sufixo `_cents` (e taxas `_bps` em inteiro); roundtrip AES-256-GCM; DTO sem claro. Não importa adapters.
- `tests/invariants/adr-0006-pda-and-webhooks.test.ts` — existem o índice único parcial `(facility_id, client_event_uuid)` e o `UNIQUE (provider, external_id)`. Não levanta servidor de webhook.
- `tests/invariants/adr-0007-timesheet-cutoff.test.ts` — `payroll_cutoff_day` default 20 e `CHECK` entre 1 e 31; estados de `overtime_requests` e `timesheet_closings` como no SQL. Não importa `rules.ts` de RH.
- Script `test` que corre estes ficheiros com o runner da decisão D1.
- `diff` automatizado: migração igual a `docs/SCHEMA.sql`.

Cada teste que protege um ramo leva o comentário `// ADR-000X` junto do código que ele guarda, se ainda não estiver lá.

**Feito quando.**

- `npm test` e `scripts/check-boundaries.ts` passam no estado da Fase 0.
- Introduzir de propósito um import cruzado de `repo.ts`, uma classe `bg-red-800`, ou uma linha a mais no SQL copiado faz falhar o comando correspondente. Reverter a seguir. O commit final fica verde.
- Nenhum teste importa serviços de domínio que esta fase proibiu.

**Ainda não.** Testes de `approveVacation`, quiosque, `closeTimesheet`, webhooks HTTP, cobertura de ecrãs de negócio.

---

## 6. Riscos que bugam o projeto se a Fase 0 for um único prompt

- **Import cruzado de `repo.ts`.** Dois módulos passam a partilhar SQL privado. O mapa diz que RH fala com receção pelo serviço, não pela tabela. Um prompt único gera os sete módulos juntos e «atalha» com imports. A fatia 3 deixa os `repo.ts` vazios; a fatia 8 parte o build se o atalho aparecer.
- **Cores Tailwind cruas.** `bg-red-800` e `text-emerald-500` ignoram o white-label de `src/ui/tokens.css`. O Pinheiro Manso deixa de ser uma paleta só. A proibição está em `AGENTS.md` §3 e em `docs/UI_STANDARDS.md` §1.
- **Auth fail-open.** Ator não encontrado devolve dados, ou a UI esconde o botão com `role` enquanto o servidor não repete a permissão. Foi o bug do protótipo que o ADR-0003 fecha. Sem o middleware da fatia 6 no sítio, cada ecrã futuro reinventa a regra.
- **Deriva do `docs/SCHEMA.sql`.** Acrescentar `schema_migrations`, tornar `webhook_inbound_queue.facility_id` obrigatório «para cumprir o ADR», ou passar dinheiro a `NUMERIC`/`FLOAT` parte a fonte única. Migração é cópia. Seed é só `INSERT`. Mudança de coluna é ADR novo.
- **Bibliotecas a mais.** ORM, kit de auth, JWT, bcrypt, SDK de pagamento ou de storage. O ADR-0001 existe porque o protótipo já acumulou dependências sem uso. A lista do §3.2 é fechada; o script da fatia 8 compara o `package.json`.
- **Duas árvores de ecrãs.** Rotas de domínio no sítio do TanStack Start e outra vez em `src/modules`. A Fase 0 regista só `/` e `/login`.
- **Dois escritores da mesma tabela.** `src/core/auth` e `src/modules/rh/repo.ts` ambos a gravar `staff_sessions`. Na Fase 0 o módulo não tem SQL.
- **`getWorkspace` ou `server.ts` único.** O ADR-0001 substitui o snapshot que recarregava 22 tabelas. Um prompt único tende a criar um endpoint agregador «provisório» que fica.
- **Modo dev privilegiado.** `ENABLE_DEV_AUTH` ou `APP_ENV` a saltar a senha, ou um `switchBadge`. O ADR-0003 recusa os dois.
- **Segredo em claro.** Chave de integração em `config_public_json` ou na resposta de leitura. A UI fica-se pelo hint de 4 caracteres.
- **Testes que obrigam o domínio a existir.** Um `adr-0004` que importa `approveVacation` faz a sessão implementar férias, escala e WhatsApp para ficar verde. Os testes da fatia 8 param na primitiva e no SQL.
- **Ferramentas de repositório no mesmo passo.** ESLint, Prettier, Husky, Storybook, Docker e CI não estão no kit. Meter tudo na fatia 1 mistura o diff da fundação com gosto de tooling.

---

## 7. Decisões fechadas

O kit não escolhia estas três. Ficaram fechadas na aprovação de 2026-12-05 e batem com os documentos: D1 não acrescenta runner fora do ADR-0001, D2 segue a legenda ✓ / ⚙ de `docs/RBAC.md` e o fail-closed do ADR-0003, D3 não diverge de `docs/SCHEMA.sql`.

**D1 — Runner de testes.** `node:test` nativo do Node.js. Se o scaffold do TanStack Start já trouxer um runner, fica esse. Não instalar Vitest nem Jest. A Fatia 1 não cria testes; o comando entra na fatia 8.

**D2 — Seed de `rh.overtime.approve`.** Modo fail-closed, 159 grants em `db/seed/0001_minimo.sql`. Só `admin` nasce com `rh.overtime.approve`. `direcao` e `financeiro` ficam sem essa permissão até configuração no painel. Aplica-se na fatia 2, não antes.

**D3 — Aplicador de SQL.** `scripts/migrate.ts` com `pg` aplica `db/migrations/0001_initial.sql` (cópia byte a byte de `docs/SCHEMA.sql`) apenas se `facilities` ainda não existir. Sem tabela extra de migrações. Aplica-se na fatia 2, não antes.

Continuam fechados pelo próprio kit, sem nova decisão: caminho `/login`, nomes `DATABASE_URL` e `SECRETS_MASTER_KEY`, npm, e a nullable de `webhook_inbound_queue.facility_id` (segue o SQL até haver ADR novo).

---

## 8. Aprovação

As fatias 1 a 8 estão aprovadas com D1, D2 e D3 fechadas como na secção 7. A execução continua uma fatia por ordem. A fatia 2 não começa no mesmo passo da fatia 1. Nenhum ecrã de módulo de negócio entra neste plano.
