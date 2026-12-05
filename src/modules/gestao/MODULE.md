# MODULE.md — Contrato Local do Módulo Configuração do Lar & Núcleo

> Id `mod_gestao`. Rota prevista `/configuracao`. Nesta fase não há rota registada nem função exportada.

## 1. Responsabilidade
Configuração do lar, espaços, preçário, perfis e aparelhos. Não executa clínica, escala, faturação nem o PDA.

Nesta fase quem escreve `audit_log` e `facility_integrations` é `src/core`. O ecrã de gestão fica para depois. `repo.ts` não tem SQL.

## 2. ADRs que Governam este Módulo
- `ADR-0001`
- `ADR-0002`
- `ADR-0003`
- `ADR-0005`
- `ADR-0007`

## 3. Tabelas Próprias (Escrita exclusiva deste módulo)
- `facilities`
- `facility_settings`
- `facility_holidays`
- `attachments`
- `facility_integrations`
- `roles`
- `role_permissions`
- `kiosk_devices`
- `audit_log`
- `floor_types`
- `floors`
- `room_types`
- `rooms`
- `resident_types`
- `pricing_matrix`
- `extra_service_catalog`

## 4. Contrato Público (`service.ts`)
Nenhuma função exportada nesta fase.

## 5. Dependências de Outros Módulos (somente via `service.ts`)
- Nenhuma.

## 6. Permissões Atómicas Utilizadas
- `dashboard.view`
- `config.facility.manage`
- `config.spaces.manage`
- `config.pricing.manage`
- `config.clinical_mode.manage`
- `config.rbac.manage`
- `config.devices.manage`
- `config.integrations.manage`
- `config.audit.view`

## 7. Regras de Negócio & Testes de Invariante
- Nenhuma regra de domínio nesta fase.
- As travas da fundação ficam em `tests/invariants/`, sem importar este `service.ts`.
