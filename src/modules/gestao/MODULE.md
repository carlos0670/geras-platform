# MODULE.md — Contrato Local do Módulo Configuração do Lar & Núcleo

> Id `mod_gestao`. Rota `/configuracao` em `src/routes/configuracao.tsx`, composta por `ConfiguracaoPage.tsx`.

## 1. Responsabilidade
Configuração do lar, espaços, preçário, perfis e aparelhos. Não executa clínica, escala, faturação nem o PDA.

A ficha (`config.facility.manage`) grava dados, quatro cores, logótipo, feriados e a série de faturação (`invoice_series_prefix`, 1 a 10 alfanuméricos, padrão FT). Não toca em `facility_settings`, `active` nem `facility_integrations`. Espaços (`config.spaces.manage`) recusam alojamento num piso com `allows_residents = false`. O preçário (`config.pricing.manage`) grava cêntimos e pontos base; a UI mostra euros e IVA em percentagem e converte o texto para inteiro exato antes da Server Function. Clínica e RH separam `config.clinical_mode.manage` (SOAP e limiares; a UI mostra °C e a base guarda décimos) de `config.rbac.manage` (corte, tolerância, janela, destino e aprovadores de horas extra). Acessos editam perfis sem a aprovação de horas extra, que fica na aba Clínica e RH. O último `admin` não é removido, não muda de código e não perde `config.rbac.manage`. Aparelhos e integrações cifradas ficam na mesma aba. Cada aba declara o impacto noutros ecrãs; aparelhos pendentes aparecem primeiro/contados; auditoria só leitura mostra quem/ação legível/motivo, incluindo reaberturas. A UI não mostra códigos de permissão nem UUIDs.

## 2. ADRs que Governam este Módulo
- `ADR-0001` (§1 Monólito Modular, §2 Isolamento, §3 RBAC, §5 RH/Fecho, §6 Rigor Financeiro e Segredos)

## 3. Tabelas Próprias (Escrita exclusiva deste módulo)
`facilities`, `facility_settings`, `facility_holidays`, `attachments`, `facility_integrations`, `roles`, `role_permissions`, `kiosk_devices`, `audit_log`, `floor_types`, `floors`, `room_types`, `rooms`, `resident_types`, `pricing_matrix`, `extra_service_catalog`.

## 4. Contrato Público (`service.ts`)
- `readFacilityIdentity` / `saveFacilityIdentity` — ficha, cores, série e logótipo, com auditoria na gravação
- `addFacilityHoliday` / `removeFacilityHoliday` — feriados do lar da sessão, com auditoria
- `readSpaces` / `saveFloorType` / `saveFloor` / `saveRoomType` / `saveRoom` — espaços do lar, com auditoria na gravação
- `readPricing` / `saveResidentType` / `savePrice` / `saveExtra` — tipos, matriz e extras em inteiros, com auditoria na gravação
- `readClinicalSettings` / `saveClinicalSettings` — modo SOAP e limiares, com auditoria na gravação
- `readClinicalReference(ctx)` — modo SOAP, limiares, quartos e tipos de utente por `{ facilityId }`, sem permissão `config.*`
- `readRhConfig` / `saveRhConfig` — corte, janela, destino e aprovadores de horas extra, com auditoria na gravação
- `readRhReference(ctx)` — corte, tolerância, janela, destino, feriados e perfis por `{ facilityId }`, sem permissão `config.*`; o perfil marca cuidador com `pda.record.create` e sem `clinica.nursing.view`
- `readFinanceReference(ctx)` — série de faturação, matriz, extras e pisos por `{ facilityId }`, sem permissão `config.*`
- `readStructureReference(ctx)` — pisos e quartos (código, lotação e estado) por `{ facilityId }`, sem permissão `config.*`
- `readAccessProfiles` / `saveAccessProfile` / `removeAccessProfile` — perfis editáveis, com auditoria na gravação
- `readDevices` / `registerDevice` / `setDeviceStatus` — aparelhos, token só uma vez, com auditoria na mudança
- `readAuthorizedKiosk(rawToken)` — aparelho PDA já autorizado, sem permissão `config.*`; o lar sai da linha do aparelho
- `readIntegrations` / `saveIntegration` — chave cifrada e hint, com auditoria na gravação
- `readAuditTrail` — trilha do lar, sem JSON e sem chaves

## 5. Dependências de Outros Módulos (somente via `service.ts`)
- Nenhuma.

## 6. Permissões Atómicas Utilizadas
`dashboard.view`, `config.facility.manage`, `config.spaces.manage`, `config.pricing.manage`, `config.clinical_mode.manage`, `config.rbac.manage`, `config.devices.manage`, `config.integrations.manage`, `config.audit.view`.

## 7. Regras de Negócio & Testes de Invariante
- Sem sessão `work`, `/configuracao` vai para `/login`. Sem `config.*`, a rota responde 403. A aba segue a permissão, nunca o perfil.
- Cada escrita valida a permissão da aba, filtra `facility_id` da sessão e, com vários efeitos, corre em transação com `writeAudit`.
- A ficha não altera `active` nem `facility_settings`. A série de faturação tem 1 a 10 letras ou algarismos.
- Piso sem alojamento recusa quarto com lotação acima de zero ou estado `ocupado`.
- Dinheiro e IVA recusam float. A base fica em `*_cents` e `tax_rate_bps`. A matriz só cruza tipos do mesmo lar.
- `payroll_cutoff_day` fica entre 1 e 31. Com corte 20, dezembro vai de 21/11 a 20/12. O destino das horas extra é `payment` ou `hour_bank`.
- O último admin não perde `config.rbac.manage`. Um perfil de sistema não é removido. A aprovação de horas extra só muda na aba Clínica e RH.
- Um aparelho `pending` pode ser autorizado ou recusado; um `authorized` pode ser revogado. A listagem não devolve o token. A integração nunca devolve a chave em claro.
- Prova: `tests/invariants/facility-identity.test.ts`, `spaces.test.ts`, `access.test.ts`, `pricing.test.ts` e `clinical-rh.test.ts`.
