# MODULE.md — Contrato Local do Módulo Operação em Campo (PDA)

> Id `mod_pda`. Rotas `/pda`, `/pda-kiosk` e `/pessoal`. O quiosque não entra na primeira rota do login.

## 1. Responsabilidade
Quiosque de campo e página pessoal. Não tem tabelas próprias.

O quiosque lista os cuidadores ativos e só depois pede o PIN. Cinco falhas bloqueiam esse colaborador 15 minutos. O aparelho continua disponível. Quem ainda tem o PIN por defeito (iniciais + ano de nascimento) entra com ele uma primeira vez e é obrigado a escolher o PIN próprio de 4 dígitos antes de registar cuidados; sem PIN definido, o quiosque diz que falta completar a ficha. O relato de cuidado nasce com `client_event_uuid` e o servidor ignora o duplicado. A avaria abre uma ordem no piso escolhido. A página pessoal mostra o calendário do mês, o detalhe do dia, a escala, as férias, o ponto e o PIN. O colaborador submete baixa ou justificação, com foto ou PDF, e fica pendente de RH.

Área de trabalho e página pessoal são sessões separadas: o login tem dois botões (mesmas credenciais, última escolha lembrada no aparelho) e a sessão nasce presa à área escolhida. Sessão pessoal não abre rotas nem APIs de trabalho; sessão de trabalho não abre a página pessoal sem trocar de área com confirmação da palavra-passe (a sessão anterior é revogada). Quem só tem `personal_access` não entra no trabalho e vice-versa. Inatividade: trabalho 20 min por defeito (`desktop_idle_minutes`), pessoal 8 h (`personal_idle_minutes`), PDA 5 min (`pda_idle_minutes`, sem deslizar).

## 2. ADRs que Governam este Módulo
- `ADR-0001` (§2 Isolamento, §3 RBAC, §8 Quiosque PDA Offline)

## 3. Tabelas Próprias (Escrita exclusiva deste módulo)
- Nenhuma.

## 4. Contrato Público (`service.ts`)
- `readKioskBoard` / `enterKiosk` — aparelho autorizado, escolha do cuidador e PIN
- `readFieldBoard` / `recordFieldEvent` / `reportFieldFault` — cuidado idempotente e avaria
- `readPersonalDesk` / `savePersonalPin` / `askPersonalVacation` — página pessoal da sessão

## 5. Dependências de Outros Módulos (somente via `service.ts`)
- `clinica.listResidentsForTenant` / `clinica.recordFieldCareForTenant` — utentes e ocorrência idempotente
- `estrutura.listOrderTargetsForTenant` / `estrutura.openOrderForTenant` — pisos e abertura da ordem
- `rh.listPdaCaregivers` / `rh.checkPdaPin` / `rh.readOwnDesk` / `rh.setOwnPdaPin` / `rh.requestOwnVacation` / `rh.submitOwnAbsence` — cuidadores, PIN, calendário, férias, ponto e baixa
- `gestao.readAuthorizedKiosk` — aparelho PDA autorizado, sem permissão `config.*`

## 6. Permissões Atómicas Utilizadas
- `pda.record.create` — modo de campo e relato
- `maintenance.order.create` — avaria no terreno

A página pessoal exige sessão `personal` ou `pda` do próprio colaborador (sessão `work` tem de trocar de área). Não exige permissão de RH.

## 7. Regras de Negócio & Testes de Invariante
- O login de trabalho continua na primeira rota acessível; o de página pessoal vai para `/pessoal`. O quiosque é um atalho no ecrã de entrada, não um destino da sessão de secretaria.
- A página pessoal não é item do menu de trabalho (`src/ui/nav.ts` só tem módulos de trabalho); no AppShell há apenas a entrada de troca de área, que pede a palavra-passe.
- Cada escrita de campo valida uma permissão atómica antes de chamar o serviço do outro módulo. O `facility_id` sai da sessão ou do aparelho autorizado.
- O PIN não se compara com a lista inteira. O bloqueio grava-se no colaborador. A temperatura entra em décimos e o ecrã mostra °C. Datas em português. Sem nomes de permissões nem identificadores visíveis.
- Prova: `tests/invariants/pda-kiosk.test.ts`.
- UI: Página Pessoal mostra próximo turno e contadores por estado; PDA em coluna mobile com motivo exato quando o botão está desativado.
