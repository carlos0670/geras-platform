# ADR-0009: Tickets Internos, Coordenação Multi-Setor e Privacidade por Setor

- **Estado:** Aceite
- **Data:** 2026-12-06
- **Módulos Afetados:** `tickets`, `clinica`, `estrutura`, `pda`, `gestao`, `core`

---

## Contexto
A operação diária de uma residência sénior envolve fluxos transversais entre setores (Admissão de Utente, Mudança de Quarto, Alta/Saída, Vistorias e Avarias com impacto em múltiplos setores). Criar pedidos informais ou misturar notas clínicas em comunicações operacionais gera atrasos, falhas de coordenação e risco de exposição de dados clínicos sensíveis a setores não clínicos (ex.: Manutenção ou Receção).

---

## Decisão
1. **Novo módulo `src/modules/tickets/` e rota `/tickets`:**
   - Tabelas aditivas em `db/migrations/0003_tickets.sql`, todas com `facility_id UUID NOT NULL` (ADR-0002): `ticket_templates`, `tickets`, `ticket_subtasks` e `ticket_comments`.
   - Coluna aditiva `salutation TEXT CHECK (salutation IN ('Sr.', 'Sra.', 'D.ª'))` em `residents`.
2. **Fecho Duplo (`closure_mode`):**
   - `internal`: atribuído automaticamente a tickets abertos via PDA (`source = 'pda'`) ou rotina do sistema (`source = 'system'`). Ao concluir, o ticket passa diretamente a `concluido`.
   - `requester_confirmation`: atribuído a tickets abertos no painel web (`source = 'panel'`). Ao concluir o trabalho, o ticket passa a `aguardando_confirmacao`; apenas quem abriu (`requester_staff_id`) ou alguém com `tickets.admin` (em substituição, com motivo obrigatório registado em `audit_log`) pode confirmar o fecho (`→ concluido`) ou devolver/reabrir (`→ em_curso`, exigindo motivo obrigatório).
   - Em tickets multi-setor, só é permitido avançar para `aguardando_confirmacao` ou `concluido` quando todas as `ticket_subtasks` com `required = TRUE` estiverem concluídas.
3. **Privacidade Segura do Utente e Isolamento por Setor:**
   - O ticket guarda um snapshot neutro (`resident_safe_label` no formato `Pronome + Último Nome`, ex.: `Sr. Ferreira`, e `room_code`) passado pelo chamador, evitando exposição de NIF/SNS/dados clínicos e impedindo importações circulares entre `tickets` e `clinica` (ADR-0001).
   - Indicações específicas ficam em `ticket_subtasks.sector_instructions` e comentários privados em `ticket_comments` (`visibility = 'sector_only'`), visíveis exclusivamente aos utilizadores do respetivo setor ou com `tickets.all.view`.
4. **RBAC por Permissões Atómicas (ADR-0003) e 8.º Perfil Template:**
   - Adicionadas 5 permissões atómicas: `tickets.create`, `tickets.own_sector.view`, `tickets.own_sector.manage`, `tickets.all.view`, `tickets.admin`.
   - Adicionado o 8.º perfil template `chefia_cuidados` (*Cuidadora Chefe*), herdando `aad` + `dashboard.view` + permissões de tickets do setor `cuidados`.
   - A determinação das filas de setor visíveis é derivada exclusivamente das permissões atómicas da sessão (nunca de `role ===` ou `job_function ===`).
5. **Templates Iniciais & Ordenação por Uso (90 dias):**
   - 5 templates padrão por lar (`admissao`, `mudanca_quarto`, `alta`, `vistoria`, `avaria`), ordenados por uso nos últimos 90 dias (`COUNT(*) ... created_at >= NOW() - INTERVAL '90 days' DESC, default_order ASC`).
   - O template `avaria` integra-se diretamente com `maintenance_orders` (`mod_estrutura`) sem duplicação: cria a ordem de manutenção e, apenas se marcado "Afeta outros setores / exige coordenação", cria o ticket vinculado (`maintenance_order_id`).

---

## Alternativas Rejeitadas
1. **Criar um ticket separado por cada setor numa Admissão:** rejeitada porque polui o painel da Direção Técnica com 5 registos soltos em vez de 1 ticket pai com progresso consolidado (`X/5` sub-tarefas concluídas).
2. **Importar `clinica/service.ts` dentro de `tickets/service.ts` para ler o nome do utente:** rejeitada porque criaria ciclo de importação quando `clinica/service.ts` chama `tickets/service.ts` na admissão/transferência/alta. O snapshot `resident_safe_label` + `room_code` resolve o acoplamento de forma unidirecional.
3. **Usar `user.role === 'manutencao'` para filtrar filas de setor:** rejeitada por violar diretamente o ADR-0003.
4. **Usar biblioteca externa de drag-and-drop para vista de cards:** rejeitada por violar o ADR-0001 (lista fechada de dependências) e prejudicar acessibilidade em ecrãs táteis/teclado; as transições fazem-se por botões explícitos na tabela, nos cards e no `<Sheet>`.

---

## Prova no Código
- Migração: `db/migrations/0003_tickets.sql`
- Módulo: `src/modules/tickets/` (`rules.ts`, `repo.ts`, `service.ts`, `schemas.ts`, `routes/TicketsPage.tsx`)
- Testes de invariante: `tests/invariants/adr-0009-tickets.test.ts`
