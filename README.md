# G.E.R.A.S.

Sistema de gestão de residência sénior (monolito modular com isolamento por lar, RBAC atómico *fail-closed* e Design System Pinheiro Manso).

A constituição do repositório está em [`AGENTS.md`](AGENTS.md), as decisões fundacionais em [`docs/adr/0001-arquitetura-consolidada.md`](docs/adr/0001-arquitetura-consolidada.md) e a matriz de permissões em [`docs/RBAC.md`](docs/RBAC.md).

## Requisitos

- Node.js `>= 22.23.5`
- PostgreSQL 16 (local ou via Docker Compose)

## Opção 1 — Arranque com Docker Compose (Modo de Teste / QA)

O [`docker-compose.yml`](docker-compose.yml) sobe o PostgreSQL na porta `5432` e a aplicação em modo de teste (`BUILD_QA_LAYER=true`, `ENABLE_DEV_AUTH=true`, `npm run dev:test`):

```bash
docker compose up -d
```

> Se já tiveres outro PostgreSQL local a usar a porta `5432`, para esse serviço/contentor antes de correr `docker compose up -d`.

Para simular todos os 9 módulos num **único comando** (aplica automaticamente `db/migrations/0001_initial.sql` e `db/seed/0001_minimo.sql` se a base estiver vazia):

```bash
docker compose exec app npm run seed:demo
```

Para limpar e recriar a simulação do zero a qualquer momento (estritamente fora de produção):

```bash
docker compose exec app npm run seed:demo -- --reset
```

- Endereço: `http://localhost:3000`
- Login de demonstração: utilizador `admin` / palavra-passe `Admin!2026` (PINs PDA `CM01`: `1357`, `CT01`: `2468`)
- Ver logs da aplicação: `docker compose logs -f app`
- Parar mantendo a base de dados (`geras_pgdata`): `docker compose down`

## Opção 2 — Arranque Local (Windows PowerShell/CMD ou Linux)

Com o PostgreSQL a correr e um ficheiro `.env` configurado a partir de [`.env.example`](.env.example) (`DATABASE_URL`, `APP_ENV=development`):

```bash
npm install

# Simulação completa num único comando (aplica schema + seed mínimo se a base estiver vazia):
npm run seed:demo

# Para limpar e recriar a simulação do zero (fora de produção):
npm run seed:demo -- --reset

# Abrir com a faixa de QA e seletor "Ver como"
npm run dev:test
```

Sem a camada de QA (desenvolvimento normal): `npm run dev`.

## Produção / Base Limpa

Para ambientes de **produção** ou para preparar uma base mínima limpa (incluindo antes de correr `npm test`), usa exclusivamente:

```bash
npm run migrate
npm run seed
```

Nunca uses `npm run seed:demo` em produção — o script recusa executar quando `APP_ENV=production`.

## Builds, Produção e Docker

Os scripts de build usam [`scripts/run-vite.ts`](scripts/run-vite.ts) para funcionar de forma idêntica em Windows e Linux/Docker:

```bash
# Build de produção (elimina fisicamente src/core/qa/ do artefacto)
npm run build
npm run start

# Build compilado com camada QA ativa (apenas fora de APP_ENV=production)
npm run build:test
npm run start
```

Para construir a imagem Docker de produção (`ARG BUILD_QA_LAYER=false` por omissão):

```bash
docker build -t geras-platform .
```

## Verificações e Testes

```bash
npm run typecheck
npm run check:boundaries
npm test
```
