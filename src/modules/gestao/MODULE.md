# MODULE.md — Contrato Local do Módulo Configuração do Lar & Núcleo

> Id `mod_gestao`. Rota `/configuracao` montada em `src/routes/configuracao.tsx`, que só compõe `src/modules/gestao/routes/ConfiguracaoPage.tsx`.

## 1. Responsabilidade
Configuração do lar, espaços, preçário, perfis e aparelhos. Não executa clínica, escala, faturação nem o PDA.

A fatia M1.2 edita a aba Dados do Lar & Identidade: dados institucionais, quatro cores, logótipo e feriados. A permissão `config.facility.manage` valida-se antes de qualquer escrita. Esta fatia não lê nem escreve `facility_settings` e não expõe o interruptor `active`. `audit_log` entra por `writeAudit` de `src/core`. Esta fatia não escreve `facility_integrations`.

A fatia M1.3 edita a aba Espaços & Alojamento: `floor_types`, `floors`, `room_types` e `rooms`. A permissão `config.spaces.manage` valida-se antes de qualquer leitura ou escrita. Um piso cujo tipo tem `allows_residents = false` não admite quartos com lotação acima de zero nem estado `ocupado`. Não há SQL para tabelas de outros módulos.

A fatia M1.4 edita a aba Tipos de Utente & Preçário: `resident_types`, `pricing_matrix` e `extra_service_catalog`. A permissão `config.pricing.manage` valida-se antes de qualquer leitura ou escrita. Mensalidades e extras gravam-se em cêntimos inteiros (`monthly_cents`, `default_cents`) e o IVA em pontos base (`tax_rate_bps`). A matriz cruza o tipo de quarto já existente com o tipo de utente do mesmo lar. Não há SQL para tabelas de outros módulos.

A fatia M1.5 edita a aba Clínica & RH. O modo SOAP e os limiares vitais exigem `config.clinical_mode.manage` antes de ler ou gravar. O corte da folha, a tolerância, a janela noturna, o destino das horas extra e os perfis com `rh.overtime.approve` exigem `config.rbac.manage`. Estes campos já vivem em `facility_settings`; a fatia só os atualiza, no lar da sessão, e não cria a tabela. A sessão (`desktop_idle_minutes`, `pda_idle_minutes`) não entra nesta escrita. O ciclo de fecho segue `payroll_cutoff_day` (padrão 20, faixa 1..31). Os aprovadores são perfis do mesmo lar. Não há SQL para tabelas de outros módulos.

A fatia M1.6 edita a aba Acessos, PDA & Integrações e fecha o módulo. Perfis e as suas permissões exigem `config.rbac.manage`. A permissão `rh.overtime.approve` não se concede nem se retira aqui: continua na aba Clínica & RH. O último perfil com código `admin` não pode ser removido nem deixar de ser admin. Aparelhos (`kiosk_devices`) exigem `config.devices.manage`: nascem `pending` e passam a `authorized`, `refused` ou `revoked`. O token de emparelhamento aparece uma vez e a base guarda só o hash. Integrações exigem `config.integrations.manage`: a chave é cifrada com AES-256-GCM antes de gravar e a resposta traz o hint dos últimos 4 caracteres, nunca o claro, o ciphertext, o iv ou a auth tag. A auditoria exige `config.audit.view` e é só leitura. O PIN do quiosque e os webhooks ficam nos módulos PDA, receção e financeiro. Não há SQL para tabelas de outros módulos.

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
- `readPricing(token)` — lê tipos de utente, tipos de quarto, matriz e extras do lar da sessão
- `saveResidentType(token, input)` — cria ou atualiza um tipo de utente, com auditoria
- `savePrice(token, input)` — cria ou atualiza uma célula da matriz em cêntimos, com auditoria
- `saveExtra(token, input)` — cria ou atualiza um extra padrão em cêntimos, com auditoria
- `readClinicalSettings(token)` — lê o modo SOAP e os limiares do lar da sessão
- `saveClinicalSettings(token, input)` — grava o modo SOAP e os limiares, com auditoria
- `readRhConfig(token)` — lê os campos de RH e os perfis aprovadores de horas extra
- `saveRhConfig(token, input)` — grava os campos de RH e a permissão `rh.overtime.approve` dos perfis, com auditoria
- `readAccessProfiles(token)` — lê os perfis e as permissões do lar da sessão
- `saveAccessProfile(token, input)` — cria ou atualiza um perfil e as permissões editáveis, com auditoria
- `removeAccessProfile(token, input)` — remove um perfil que não seja o último admin nem um perfil de sistema, com auditoria
- `readDevices(token)` — lê os aparelhos do lar, sem token
- `registerDevice(token, input)` — regista um aparelho pendente e devolve o token de emparelhamento uma vez
- `setDeviceStatus(token, input)` — autoriza, recusa ou revoga um aparelho, com auditoria
- `readIntegrations(token)` — lê pagamentos, fiscal e WhatsApp, só com o hint da chave
- `saveIntegration(token, input)` — grava a integração com a chave cifrada, com auditoria
- `readAuditTrail(token)` — lê a trilha do lar, sem o JSON e sem chaves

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
- Sem `config.pricing.manage`, o preçário não se lê nem se grava (401/403) e a base não muda.
- Um valor monetário que não seja inteiro em cêntimos é recusado. `monthly_cents` e `default_cents` permanecem inteiros.
- A célula da matriz só liga tipos de quarto e de utente do mesmo lar.
- Sem `config.clinical_mode.manage`, o modo SOAP e os limiares não se leem nem se gravam (401/403) e a base não muda.
- Sem `config.rbac.manage`, os campos de RH e os aprovadores não se leem nem se gravam (401/403) e a base não muda.
- `payroll_cutoff_day` fica entre 1 e 31. O ciclo de um mês fecha nesse dia e abre no dia seguinte ao corte do mês anterior. Com corte 20, dezembro vai de 21/11 a 20/12.
- O destino das horas extra é `payment` ou `hour_bank`. A permissão gravada nos perfis é só `rh.overtime.approve`, e um perfil de outro lar é recusado na mesma transação.
- Sem `config.rbac.manage`, os perfis não se leem nem se gravam (401/403) e a base não muda. Sem `config.devices.manage`, os aparelhos não se leem nem se gravam. Sem `config.integrations.manage`, as integrações não se leem nem se gravam. Sem `config.audit.view`, a trilha não se lê.
- O último perfil `admin` não é removido nem muda de código. Um perfil de sistema também não é removido. `rh.overtime.approve` fica como a M1.5 a deixou.
- Um aparelho `pending` pode ser autorizado ou recusado. Um aparelho `authorized` pode ser revogado. A listagem não devolve o token.
- A resposta e a trilha de uma integração não contêm a chave em claro. A base guarda ciphertext, iv e auth tag. Sem chave nova, a cifra anterior mantém-se. A configuração pública recusa a chave e nomes de campo que a pareçam.
- Prova: `tests/invariants/adr-0003-facility-identity.test.ts`, `tests/invariants/adr-0003-spaces.test.ts`, `tests/invariants/adr-0003-access.test.ts`, `tests/invariants/adr-0005-pricing.test.ts` e `tests/invariants/adr-0007-clinical-rh.test.ts`.
