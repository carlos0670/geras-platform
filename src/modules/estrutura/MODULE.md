# MODULE.md — Contrato Local do Módulo Instalações & Manutenção

> Id `mod_estrutura`. Rota prevista `/estrutura`. Nesta fase não há rota registada nem função exportada.

## 1. Responsabilidade
Mapa de pisos, equipamentos e ordens de manutenção. Não guarda dados clínicos nem emite faturas.

## 2. ADRs que Governam este Módulo
- `ADR-0001`
- `ADR-0002`
- `ADR-0003`
- `ADR-0005`

## 3. Tabelas Próprias (Escrita exclusiva deste módulo)
- `equipment`
- `maintenance_orders`

## 4. Contrato Público (`service.ts`)
Nenhuma função exportada nesta fase.

## 5. Dependências de Outros Módulos (somente via `service.ts`)
- `mod_financeiro` — baixa de insumos e contas a pagar de prestadores (só via `service.ts`, ainda sem função)
- `mod_gestao` — leitura de pisos e quartos (só via `service.ts`, ainda sem função)

## 6. Permissões Atómicas Utilizadas
- `estrutura.floors.view`
- `estrutura.equipment.manage`
- `maintenance.order.create`
- `maintenance.order.manage`

## 7. Regras de Negócio & Testes de Invariante
- Nenhuma regra de domínio nesta fase.
- As travas da fundação ficam em `tests/invariants/`, sem importar este `service.ts`.
