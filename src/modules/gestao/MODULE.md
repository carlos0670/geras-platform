# MODULE.md — Contrato Local do Módulo Configuração do Lar & Núcleo

> Id `mod_gestao`. Rota `/configuracao`. A fatia M1.2 regista a aba 1.

## 1. Responsabilidade
Configuração do lar, espaços, preçário, perfis e aparelhos. Não executa clínica, escala, faturação nem o PDA.

A aba **Dados do Lar & Identidade** grava o perfil institucional, o horário de visitas, as cores e o logotipo white-label, e os feriados do lar. As abas Espaços, Preçário, Clínica & RH e Acessos/PDA/Integrações ainda não estão implementadas. `audit_log` continua a ser escrito por `src/core` dentro da transação deste módulo.

## 2. ADRs que Governam este Módulo
- `ADR-0001`
- `ADR-0002`
- `ADR-0003`
- `ADR-0004`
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
- `getFacilityIdentity(ctx)` — perfil, cores, URL assinada do logotipo e feriados do lar
- `updateFacilityProfile(actor, input)` — dados institucionais e horário de visitas, com auditoria
- `updateFacilityBrand(actor, input)` — quatro cores white-label, com auditoria
- `uploadFacilityLogo(actor, input)` / `removeFacilityLogo(actor)` — gravar ou retirar o logotipo
- `createHoliday(actor, input)` / `deleteHoliday(actor, id)` — feriados do lar; data repetida responde 409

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
- Sem `config.facility.manage` a escrita responde 403 e não grava (ADR-0003) → `tests/invariants/adr-0002-facility-identity.test.ts`
- `visitHoursStart` tem de ser anterior a `visitHoursEnd`
- Perfil e `audit_log` gravam na mesma transação (ADR-0004)
- Feriados filtram pelo `facility_id` da sessão (ADR-0002); `(facility_id, holiday_date)` repetido responde 409
- Logotipo só em PNG, JPEG ou WebP, no máximo 2 MB
