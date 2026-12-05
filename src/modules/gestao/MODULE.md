# MODULE.md — Contrato Local do Módulo Configuração do Lar & Núcleo

> Id `mod_gestao`. Rota `/configuracao` montada em `src/routes/configuracao.tsx`, que só compõe `src/modules/gestao/routes/ConfiguracaoPage.tsx`.

## 1. Responsabilidade
Configuração do lar, espaços, preçário, perfis e aparelhos. Não executa clínica, escala, faturação nem o PDA.

A fatia M1.2 edita a aba Dados do Lar & Identidade: dados institucionais, quatro cores, logótipo e feriados. A permissão `config.facility.manage` valida-se antes de qualquer escrita. Esta fatia não lê nem escreve `facility_settings` e não expõe o interruptor `active`. `audit_log` entra por `writeAudit` de `src/core`. `facility_integrations` continua só no núcleo.

A fatia M1.3 edita a aba Espaços & Alojamento: `floor_types`, `floors`, `room_types` e `rooms`. A permissão `config.spaces.manage` valida-se antes de qualquer leitura ou escrita. Um piso cujo tipo tem `allows_residents = false` não admite quartos com lotação acima de zero nem estado `ocupado`. Não há SQL para tabelas de outros módulos.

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
- `readFacilityIdentity(token)` — lê a ficha da facility da sessão
- `saveFacilityIdentity(token, input)` — grava dados, quatro cores e logótipo, com auditoria
- `addFacilityHoliday(token, input)` — acrescenta um feriado do mesmo lar
- `removeFacilityHoliday(token, input)` — remove um feriado do mesmo lar
- `readSpaces(token)` — lê tipos de piso, pisos, tipos de quarto e quartos do lar da sessão
- `saveFloorType(token, input)` — cria ou atualiza um tipo de piso, com auditoria
- `saveFloor(token, input)` — cria ou atualiza um piso, com auditoria
- `saveRoomType(token, input)` — cria ou atualiza um tipo de quarto, com auditoria
- `saveRoom(token, input)` — cria ou atualiza um quarto, com auditoria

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
- Sem `config.facility.manage`, a ficha não se lê nem se grava (401/403) e a base não muda.
- A escrita filtra `facility_id` da sessão, corre em transação com `writeAudit` e não altera a coluna `active` nem `facility_settings`.
- Sem `config.spaces.manage`, os espaços não se leem nem se gravam (401/403) e a base não muda.
- Piso com `allows_residents = false` rejeita quarto com lotação acima de zero ou estado `ocupado`. A mesma recusa vale ao retirar o alojamento de um tipo, ou ao mudar um piso para esse tipo, enquanto existir um quarto nessas condições.
- Prova: `tests/invariants/adr-0003-facility-identity.test.ts` e `tests/invariants/adr-0003-spaces.test.ts`.
