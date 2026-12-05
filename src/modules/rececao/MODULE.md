# MODULE.md — Contrato Local do Módulo Receção & Famílias

> Id `mod_rececao`. Rota prevista `/rececao`. Nesta fase não há rota registada nem função exportada.

## 1. Responsabilidade
Portaria, visitas e canal familiar, incluindo a fila de webhooks. Não altera a ficha clínica nem a folha de ponto.

## 2. ADRs que Governam este Módulo
- `ADR-0002`
- `ADR-0003`
- `ADR-0006`

## 3. Tabelas Próprias (Escrita exclusiva deste módulo)
- `visits`
- `gate_passes`
- `family_messages`
- `webhook_inbound_queue`
- `whatsapp_outbox`

## 4. Contrato Público (`service.ts`)
Nenhuma função exportada nesta fase.

## 5. Dependências de Outros Módulos (somente via `service.ts`)
- `mod_clinica` — consulta utentes e familiares (só via `service.ts`, ainda sem função)
- `mod_rh` — regista ponto de colaboradores via Portaria (só via `service.ts`, ainda sem função)

## 6. Permissões Atómicas Utilizadas
- `rececao.portaria.manage`
- `rececao.visit.view`
- `rececao.visit.manage`
- `rececao.family.communicate`

## 7. Regras de Negócio & Testes de Invariante
- Nenhuma regra de domínio nesta fase.
- As travas da fundação ficam em `tests/invariants/`, sem importar este `service.ts`.
