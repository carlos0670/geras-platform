# MODULE.md — Contrato Local do Módulo Instalações & Manutenção

> Id `mod_estrutura`. Rota `/estrutura` em `src/routes/estrutura.tsx`, composta por `EstruturaPage.tsx`.

## 1. Responsabilidade
Mapa por piso com escolha de visualização do utilizador (Lista expansível por defeito, Cartões ou Planta esquemática por piso; preferência guardada no navegador), estado do quarto e ocupação camas/quartos, equipamentos com atenção primeiro e ordens com prestador real, idade e prioridade. Não guarda dados clínicos, não edita pisos e não emite faturas de utentes.

A ordem liga-se a um piso, a um quarto ou a um equipamento. Ao concluir, o custo é a soma dos insumos retirados do stock e da conta do prestador. O mapa mostra o estado do quarto, sem ficha clínica.

## 2. ADRs que Governam este Módulo
- `ADR-0001` (§1 Monólito Modular, §2 Isolamento, §3 RBAC, §6 Rigor Financeiro)

## 3. Tabelas Próprias (Escrita exclusiva deste módulo)
- `equipment`
- `maintenance_orders`

## 4. Contrato Público (`service.ts`)
- `readMap` — pisos, quartos, ocupação e equipamentos do lar
- `readEquipment` / `saveEquipment` — registo do equipamento
- `readOrders` / `openOrder` — consulta e abertura da ordem
- `listOrderTargetsForTenant` / `openOrderForTenant` — pisos e abertura a partir do PDA; o chamador valida `maintenance.order.create`
- `startOrder` / `cancelOrder` / `completeOrder` — assunção, cancelamento e conclusão
- `issueOrderStock` — baixa de insumo na ordem em curso
- `openOrderPayable` — conta a pagar do prestador na ordem em curso

## 5. Dependências de Outros Módulos (somente via `service.ts`)
- `gestao.readStructureReference({ facilityId })` — pisos e quartos, sem permissão `config.*`
- `clinica.countActiveResidentsByRoom({ facilityId })` — utentes ativos por quarto, sem ficha
- `financeiro.readMaintenanceCatalog({ facilityId })` — artigos e fornecedores, sem permissão `financeiro.*`
- `financeiro.recordStockIssueForTenant` — baixa de stock e custo em cêntimos
- `financeiro.openPayableForTenant` — conta a pagar do prestador

## 6. Permissões Atómicas Utilizadas
- `estrutura.floors.view`
- `estrutura.equipment.manage`
- `maintenance.order.create`
- `maintenance.order.manage`

## 7. Regras de Negócio & Testes de Invariante
- Sem sessão `work`, `/estrutura` vai para `/login`. Sem `estrutura.*` nem `maintenance.*`, a rota responde 403. A aba segue a permissão.
- Cada escrita valida uma permissão atómica, filtra `facility_id` da sessão e, com vários efeitos, corre em transação com `writeAudit`.
- Não há SQL às tabelas da gestão nem do financeiro. A leitura de pisos usa `readStructureReference`.
- A ordem nasce `aberta`, passa a `em_curso` e daí a `concluida` ou `cancelada`. Sem piso, quarto ou equipamento, a abertura é recusada.
- Dinheiro fica em cêntimos. A interface mostra euros e a ocupação em percentagem. Datas em português. Sem nomes de permissões nem identificadores visíveis.
- A ocupação conta utentes ativos ou internados sobre a lotação. Quarto cheio fica ocupado; com vaga, parcial.
- Prova: `tests/invariants/estrutura.test.ts`.
