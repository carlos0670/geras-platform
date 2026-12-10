# G.E.R.A.S.

Sistema de gestão de residência sénior (monolito modular com isolamento por lar, RBAC atómico *fail-closed* e Design System Pinheiro Manso).

A constituição do repositório está em [`AGENTS.md`](AGENTS.md), os ADRs em [`docs/adr/INDEX.md`](docs/adr/INDEX.md) e a matriz de permissões em [`docs/RBAC.md`](docs/RBAC.md).

## Requisitos

- Node.js `>= 22.23.5`
- PostgreSQL 16 (local ou via Docker Compose)

## Opção 1 — Arranque com Docker Compose (Modo de Teste / QA)

O [`docker-compose.yml`](docker-compose.yml) sobe o PostgreSQL na porta `5432` e a aplicação em modo de teste (`BUILD_QA_LAYER=true`, `ENABLE_DEV_AUTH=true`, `npm run dev:test`):

```bash
docker compose up -d
```

> Se já tiveres outro PostgreSQL local a usar a porta `5432`, para esse serviço/contentor antes de correr `docker compose up -d`.

Na **primeira vez** (com a base ainda vazia):

```bash
docker compose exec app npm run migrate
docker compose exec app npm run seed:demo
docker compose exec -T db psql -U geras -d geras < db/migrations/0003_tickets.sql
```

*(O terceiro comando é idempotente e garante os 5 templates iniciais de Tickets quando `migrate` correu antes do `seed` inicial.)*

- Endereço: `http://localhost:3000`
- Login de demonstração: utilizador `admin` / senha `Admin!2026` (PINs PDA `CM01`: `1357`, `CT01`: `2468`)
- Ver logs da aplicação: `docker compose logs -f app`
- Parar mantendo a base de dados (`geras_pgdata`): `docker compose down`

## Opção 2 — Arranque Local (Windows PowerShell/CMD ou Linux)

Com o PostgreSQL a correr e um ficheiro `.env` configurado a partir de [`.env.example`](.env.example) (`DATABASE_URL`, `APP_ENV=development`):

```bash
npm install

# Apenas na primeira vez com a base vazia:
npm run migrate
npm run seed:demo
psql "$DATABASE_URL" -f db/migrations/0003_tickets.sql

# Abrir com a faixa de QA e seletor "Ver como"
npm run dev:test
```

Sem a camada de QA (desenvolvimento normal): `npm run dev`.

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
