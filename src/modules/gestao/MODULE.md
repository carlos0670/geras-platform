# MODULE.md — Contrato Local do Módulo Configuração do Lar & Núcleo

> Id `mod_gestao`. Rota `/configuracao` montada em `src/routes/configuracao.tsx`, que só compõe `src/modules/gestao/routes/ConfiguracaoPage.tsx`.

## 1. Responsabilidade
Configuração do lar, espaços, preçário, perfis e aparelhos. Não executa clínica, escala, faturação nem o PDA.

A fatia M1.1 mostra o shell autenticado e as cinco abas oficiais, filtradas por permissão atómica. Ainda não há formulários de escrita. `repo.ts` não tem SQL: a sessão, o tema e as permissões saem de `src/core/auth`. Quem escreve `audit_log` e `facility_integrations` continua a ser `src/core`.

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
Nenhuma função de escrita exportada nesta fatia.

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
- Sem sessão `work` válida, `/configuracao` redireciona para `/login`.
- Sem nenhuma permissão `config.*`, a rota responde 403 e mostra `Notice` (ADR-0003). As abas visíveis dependem da permissão atómica, nunca do perfil.
- As travas da fundação ficam em `tests/invariants/`, sem importar este `service.ts`.
