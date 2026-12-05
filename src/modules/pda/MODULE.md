# MODULE.md — Contrato Local do Módulo Operação em Campo (PDA)

> Id `mod_pda`. Rota prevista `/pda`. Nesta fase não há rota registada nem função exportada.

## 1. Responsabilidade
Operação de campo no aparelho. Não tem tabelas próprias: grava cuidados e avarias pelos serviços de clínica e de instalações.

## 2. ADRs que Governam este Módulo
- `ADR-0002`
- `ADR-0003`
- `ADR-0006`

## 3. Tabelas Próprias (Escrita exclusiva deste módulo)
- Nenhuma. O mapa declara zero tabelas próprias.

## 4. Contrato Público (`service.ts`)
Nenhuma função exportada nesta fase.

## 5. Dependências de Outros Módulos (somente via `service.ts`)
- `mod_clinica` — grava care_events idempotentes e abre alerts (só via `service.ts`, ainda sem função)
- `mod_estrutura` — abre ordens de manutenção no terreno (só via `service.ts`, ainda sem função)

## 6. Permissões Atómicas Utilizadas
- `pda.record.create`

## 7. Regras de Negócio & Testes de Invariante
- Nenhuma regra de domínio nesta fase.
- As travas da fundação ficam em `tests/invariants/`, sem importar este `service.ts`.
