# AGENTS.md — G.E.R.A.S. (geras-platform)

Monolito modular, residência sénior. React 19 + TanStack Start/Router + Tailwind 4 + PostgreSQL (`pg`, SQL direto, sem ORM) + Zod + TypeScript strict. Node >= 22.23.5.

## Regra de ouro para poupar contexto

Não leias o repositório inteiro. Para qualquer tarefa lê só: este ficheiro + `src/modules/<modulo>/MODULE.md` do módulo afetado + os ficheiros que fores alterar. `docs/ARQUITETURA.md` e `docs/project-map.json` só se a tarefa cruzar módulos. Nunca leias `package-lock.json`, `src/routeTree.gen.ts` (gerado), `scripts/seed-demo.ts` nem `docs/SCHEMA.sql` inteiro — procura a tabela com grep.

## Mapa

```text
src/routes/<rota>.tsx        casca fina: liga rota -> página do módulo. Quase nunca se mexe.
src/modules/<modulo>/        onde vive 90% do trabalho
  MODULE.md                  contrato: tabelas próprias, API pública, permissões, regras
  schemas.ts                 Zod + DTOs (público)
  rules.ts                   regras puras, sem BD (público)
  service.ts                 casos de uso + API pública p/ outros módulos (público)
  repo.ts                    SQL, privado: nenhum outro módulo importa
  routes/*-fns.ts            server functions (fronteira cliente/servidor)
  routes/*Panel.tsx          ecrãs/abas; *Page.tsx compõe as abas
  routes/labels.ts           textos PT-PT; display-units.ts conversão €/horas; fields.tsx campos
src/core/                    auth/ rbac/ db/ audit/ crypto/ storage/ qa/ (QA só dev)
src/ui/                      design system: tokens.css, Btn, Field, DataTable, Sheet, AppShell, nav.ts
src/config/                  env.ts (Zod), theme.config.ts (white-label)
db/migrations/               SQL numerado; docs/SCHEMA.sql tem de ser idêntico a 0001_initial.sql
tests/invariants/            1 ficheiro por domínio; é aqui que se prova regra de negócio
scripts/                     migrate, seed, seed-demo (nunca produção), check-*
```

Módulos: `visao-geral` (agrega, sem tabelas/SQL), `clinica` (utentes, enfermaria, alertas, passagem turno), `rececao` (portaria, visitas, famílias, WhatsApp), `estrutura` (pisos/quartos, manutenção, equipamentos), `rh` (colaboradores, escala, férias, presenças, fecho), `financeiro` (contratos, faturação, stock, compras, caixa), `tickets`, `gestao` (configuração do lar, espaços, preçário, acessos — rota `/configuracao`), `pda` (quiosque/pessoal, sem tabelas próprias).

## Receitas — onde mexer

| Pedido | Ficheiros |
|---|---|
| Texto/label/estado visível | `routes/labels.ts` do módulo; se for menu, `src/ui/nav.ts` |
| Campo novo num formulário | `schemas.ts` → `routes/*-fns.ts` → `*Panel.tsx`; se grava, `service.ts`+`repo.ts` |
| Regra de negócio / cálculo | `rules.ts` (pura) + teste em `tests/invariants/<dominio>.test.ts` |
| Nova escrita/operação | `service.ts` (transação + permissão + auditoria) chamando `repo.ts` |
| Query nova | só no `repo.ts` do módulo dono da tabela; outro módulo pede via `service.ts` dele |
| Ecrã/aba nova | `routes/<Nome>Panel.tsx` + registar em `<Modulo>Page.tsx`; rota nova só em `src/routes/` |
| Permissão nova | `src/core/rbac/permissions.ts` + `docs/RBAC.md` + `db/seed/0001_minimo.sql` + `src/modules/gestao/routes/permission-labels.ts` + `MODULE.md` do módulo + `tests/invariants/rbac.test.ts` |
| Tabela/coluna nova | nova migração em `db/migrations/` + atualizar MODULE.md; nunca editar 0001 se já aplicada |
| Cor/tema/logo | `src/ui/tokens.css`, `src/config/theme.config.ts`; nunca cor Tailwind crua (`bg-red-500` falha no check) |
| Componente partilhado | `src/ui/` — mas `src/ui` nunca importa módulos (exceção: AppShell) |
| Bug num módulo | reproduzir no teste de invariante desse domínio antes de corrigir |

## Invariantes que não se quebram

1. **Isolamento:** toda a query de negócio filtra `facility_id` da sessão. Nunca confiar em `facility_id` vindo do cliente.
2. **RBAC atómico fail-closed:** cada escrita valida permissão `dominio.acao` via `require-permission`. Nunca comparar `role ===` ou `job_function ===` (o check reprova).
3. **Fronteiras:** módulo só importa `service.ts`/`schemas.ts`/`rules.ts` de outro módulo. Nunca `repo.ts` nem `routes/` alheios.
4. **Transação + auditoria:** escrita com vários efeitos corre em transação (`src/core/db/transaction.ts`) com `writeAudit`.
5. **Dinheiro em cêntimos** (`BIGINT`), IVA em pontos base. UI converte sem float (`display-units.ts`). Datas/horas `Europe/Lisbon`.
6. **Imutabilidade:** fatura emitida, nota clínica assinada, fecho de folha e snapshot não se editam nem apagam; corrige-se com nota de crédito/adenda/acerto. Medicação removida vai para histórico, nunca `DELETE`.
7. **QA fora de produção:** `src/core/qa/` e dev-auth só com `BUILD_QA_LAYER=true`+`ENABLE_DEV_AUTH=true`; build de produção remove fisicamente. Nunca enfraquecer isto.
8. **Segredos:** credenciais de integrações cifradas AES-256-GCM; UI mostra só últimos 4. Nunca escrever segredo/password em código, doc ou log.
9. **Dependências:** lista fechada em `scripts/check-boundaries.ts`. Dependência nova exige atualizar essa lista e justificar.
10. **PT-PT** em toda a UI e mensagens.

## Verificação (correr sempre, nesta ordem)

```bash
npm run typecheck
npm run check:boundaries
npm test            # invariantes; precisa de BD de teste migrada+semeada (migrate+seed, nunca seed:demo)
```

Mudança só visual/texto: typecheck + check:boundaries chegam. Regra/serviço/SQL: os três, com teste novo ou atualizado no domínio.

## Proibições e armadilhas

- Não editar `src/routeTree.gen.ts` (gerado pelo router), `package-lock.json` à mão, nem `docs/SCHEMA.sql` sem o par em `db/migrations/0001_initial.sql` (o check compara byte a byte).
- Não correr `seed:demo` fora de teste local; recusa em produção, mas destrói dados de simulação com `--reset`.
- `service.ts`/`repo.ts` de rh, financeiro e gestao têm 1400–2600 linhas: procura a função com grep e edita cirurgicamente; não reescrevas o ficheiro.
- `fields.tsx` e `display-units.ts` estão copiados por módulo: corrigir num não corrige nos outros — verifica se a correção é para todos.
- Sem ORM e sem framework de testes externo: SQL parametrizado à mão, `node:test`. Não introduzir Prisma/Jest/etc.
- Polling que recarregue listas inteiras está proibido na prática: custa transferência na BD. Pede só o que mudou.
- Se a tarefa não disser o módulo, identifica-o pelo MODULE.md mais provável e confirma antes de espalhar alterações por vários módulos.
- Hotspots de churn: `gestao` e `rh` mudam mais; `docs/project-map.json` é derivado — atualiza-o só se a tarefa mudar módulos/rotas, não por reflexo.
- Não há scheduler: passagem de turno, outbox WhatsApp/webhook e alertas de stock/atraso não correm sozinhos. Não prometas automação que dependa disso sem o implementar.

## Nomenclatura PT-PT

Texto visível sempre português de Portugal. Glossário completo em `docs/NOMENCLATURA_PT_PT.md`.
Usar: vencimento (não salário), registo de presenças/picagem (não ponto), área/serviço
(não setor), requerente (não solicitante), palavra-passe (não senha), email (não e-mail),
categoria/função (não cargo), recusar (não rejeitar), cartões (não cards), alterar (não remarcar férias), ecrã, ficheiro, utilizador,
telemóvel, equipa, guardar, pesquisar, eliminar, utente, lar, morada, contacto.
Manter "cuidador(es)" e "cuidadoras responsáveis" (decisão da residência — não substituir automaticamente por "ajudante de ação direta").
Identificadores internos não se renomeiam por estética: rotas (`/tickets`, `tab=ponto`),
permissões (`dashboard.*`), tabelas, enums e auditoria só mudam com migração numerada.
Muda-se o rótulo que o utilizador lê; o identificador fica.
