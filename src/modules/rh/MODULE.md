# MODULE.md — Contrato Local do Módulo Equipa, Escala & Ponto

> Id `mod_rh`. Rota `/rh` em `src/routes/rh.tsx`, composta por `RhPage.tsx`. Depende de `mod_gestao`.

## 1. Responsabilidade
Colaboradores, escala, férias, trocas, ponto e fecho da folha. Não envia mensagens e não publica o custo no financeiro.

A ficha guarda identificação, contrato, saldo de férias, vencimento em cêntimos e a duração diária do turno em minutos (padrão 480). A UI mostra euros e a duração em horas. Desativar um colaborador revoga as sessões ativas. A escala distingue edição aberta, recente, retificação e dia de folha fechada. As férias aprovadas descontam o saldo e marcam a escala. A troca confirmada reescreve as duas células. Quando o colega aceita, nasce ticket de coordenação para RH e direção técnica, e para cuidados só se a direção tiver autorizado o perfil das cuidadoras responsáveis a ver todas as trocas (`rh.swap.view_all` em Clínica & RH); o ticket fica ligado à troca (`shift_swaps.ticket_id`), conclui ao confirmar e cancela ao recusar, sem duplicar. O ponto manual e o ponto de portaria geram hora extra pendente. O fecho mostra prévia por pessoa, bloqueios todos de uma vez e desconto estimado da falta injustificada em euros; grava período e snapshot. Fechou, fechou: reabrir exige outra pessoa com `rh.timesheet.close` a confirmar com a própria palavra-passe, com motivo e auditoria de quem pediu/autorizou.

`src/core/auth` continua a criar sessões e a gravar a palavra-passe. Este módulo cria o utilizador, revoga sessões ao desativar e recusa a autenticação de quem está inativo.

Acesso do colaborador: utilizador vazio na ficha gera `primeironome.ultimonome` (minúsculas, sem acentos; colisão com sufixo numérico), editável como antes. Login criado/liberado nasce com palavra-passe temporária `Manso#NNNN` (aleatória por pessoa, só hash guardado), mostrada uma vez a quem cria, válida 7 dias e com troca obrigatória no primeiro acesso, na área de trabalho ou na página pessoal. Na ficha, «Gerar nova palavra-passe temporária» repõe o acesso (revoga sessões, audita quem gerou sem registar o valor). A ficha guarda a data de nascimento; com ela, quem ainda não tem PIN recebe o PIN por defeito do PDA (iniciais + ano, ex.: `MS1985`), válido só para a primeira entrada no quiosque, onde escolhe o PIN próprio de 4 dígitos. Sem data de nascimento o PIN fica por definir e a ficha diz o que falta. «Repor PIN do PDA por defeito» volta a esse estado.

## 2. ADRs que Governam este Módulo
- `ADR-0001` (§2 Isolamento, §3 RBAC, §4 Transações, §5 RH, Ponto e Fecho)

## 3. Tabelas Próprias (Escrita exclusiva deste módulo)
`staff`, `staff_logins`, `staff_sessions`, `password_links`, `scale_months`, `scale_cells`, `scale_revisions`, `vacation_requests`, `shift_swaps`, `staff_absences`, `attendance_records`, `overtime_requests`, `timesheet_closings`, `timesheet_closing_lines`, `timesheet_adjustments`.

## 4. Contrato Público (`service.ts`)
- `listStaffForTenant` — colaboradores do lar, sem vencimento; o chamador valida `rh.*`
- `readDayScaleForTenant` — turnos planeados do dia (`scale_cells`) por colaborador no lar; consumido pela portaria
- `recordAttendanceForTenant` — ponto de portaria ou quiosque; sinaliza entrada fora da escala quando não há turno trabalhável (`M/T/N/D/G`) e grava auditoria `attendance.off_schedule`
- `listPdaCaregivers` / `checkPdaPin` — lista e PIN do quiosque, bloqueio no colaborador; o chamador já autenticou o aparelho
- `readOwnDesk` / `setOwnPdaPin` / `requestOwnVacation` / `submitOwnAbsence` — página pessoal do próprio colaborador
- `listStaff` / `saveStaff` / `deactivateStaff` — fichas da sessão; `saveStaff` pode devolver `issuedAccess` (temporária mostrada uma vez)
- `issueStaffAccess` / `resetStaffPdaPin` — gerar nova temporária / repor PIN por defeito, a partir da ficha
- `replaceDefaultPdaPin` — primeira entrada no quiosque: confirma o PIN por defeito e grava o PIN próprio
- `readScale` / `editScaleCell` / `publishScale` — escala
- `proposeShiftSwap` / `acceptShiftSwap` / `refuseShiftSwap` / `confirmShiftSwap` — trocas
- `readVacations` / `requestVacation` / `approveVacation` / `refuseVacation` / `cancelVacation` / `rescheduleVacation` — férias
- `readAttendance` / `recordManualAttendance` / `rectifyAttendance` / `approveAttendance` / `readStaffAttendanceSheet` / `recordAbsence` / `reviewAbsence` / `confirmMissedShift` — ponto, origem enfermaria, aprovação de horas manuais da portaria, folha individual A4 vertical e baixas
- `decideOvertime` / `confirmMissedShiftsBulk` / `closeTimesheet` / `reopenTimesheet` / `addTimesheetAdjustment` — hora extra, faltas em massa, fecho-recibo com prévia e desconto, reabertura com duas autorizações e acerto

## 5. Dependências de Outros Módulos (somente via `service.ts`)
- `gestao.readRhReference({ facilityId })` — corte, tolerância, janela noturna, destino da hora extra, feriados e perfis (com a marca de cuidador), sem permissão `config.*`
- `gestao.readFacilityIdentity` — nome, NIF e logótipo da impressão; se a sessão não abre a ficha, a grelha segue sem cabeçalho
- `mod_rececao` — ainda sem função pública para a fila de mensagens
- `mod_financeiro` — ainda sem função pública para o custo da folha

## 6. Permissões Atómicas Utilizadas
`rh.staff.view`, `rh.staff.manage`, `rh.staff.salary_view`, `rh.scale.view`, `rh.scale.manage`, `rh.scale.edit_past`, `rh.vacation.approve`, `rh.swap.view_all`, `rh.swap.confirm`, `rh.attendance.manage`, `rh.overtime.approve`, `rh.timesheet.close`.

## 7. Regras de Negócio & Testes de Invariante
- Sem sessão `work`, `/rh` vai para `/login`. Sem `rh.*`, a rota responde 403. A aba segue a permissão.
- Cada escrita valida uma permissão atómica, filtra `facility_id` da sessão e, com vários efeitos, corre em transação com `writeAudit`.
- Corte, feriados e perfis leem-se por `readRhReference`. Não há SQL às tabelas da gestão.
- Desativar revoga `staff_sessions`. `authenticate` exige `staff.active = TRUE` e responde 401.
- O último administrador ativo não é desativado. Ninguém desativa a própria conta.
- Aprovação de férias desconta `vacation_previous` e depois `vacation_left`, marca `FER` e falha sem saldo, com recuo da transação.
- A troca confirmada troca os códigos das duas células.
- Hora extra acima da tolerância e registos manuais da portaria em `pendente_rh` bloqueiam o fecho da folha até decisão/aprovação ou retificação pelo RH (`rh.attendance.manage`, com `writeAudit`). Dia de folha fechada não se edita na escala; o acerto vai para a folha seguinte.
- M, T, N, D e G contam a duração da ficha no ponto, na hora extra e no fecho. DSR, DSC, FER, AUS e dia vazio contam zero.
- Em Colaboradores, barra de pesquisa (nome/crachá), filtros (perfil/função, turno padrão e estado) e botão **Folha de Presença** por linha com vista imprimível em **A4 vertical (retrato)**, navegação ilimitada de meses respeitando `payroll_cutoff_day`, cabeçalho `PrintMasthead`, totais e assinaturas.
- A grelha do mês fixa a coluna do colaborador, usa seletor horizontal compacto `[ ‹ ] · Mês Ano · [ › ]`, é apresentada numa folha A4 horizontal e tem uma linha por pessoa da aba ativa, na ordem do nome, sem linhas vazias nem pessoas de outras abas. Mostra os dias com o dia da semana e o total de cada turno só dessas pessoas. O menu de funções mantém-se numa única linha navegável acima da legenda. Os cuidadores (`pda.record.create` sem `clinica.nursing.view`) ficam em Cuidadores manhã, tarde e noite, e em Cuidadores rotativos quando o horário não é M, T ou N. As outras funções agrupam-se pelo cargo, ou pelo nome do perfil, em ordem alfabética. A edição manual segue o horário da ficha: manhã, tarde, noite ou dia só aceitam esse turno e os descansos; horário geral ou rotativo aceita todos os turnos de trabalho e os descansos. Férias e ausências não se alteram na grelha. Um dia passado pede motivo.
- A impressão em A4 horizontal (Escala) e A4 vertical (Folha de Presença) esconde a navegação, botões e camada QA, inclui o cabeçalho do lar, o período, a legenda (escala) e o bloco de assinaturas. A folha fechada imprime-se à parte.
- O ponto de portaria, de enfermaria ou manual fica no lar do contexto. Turno sem picagem é «Sem pica (divergência)». Ausência aprovada passa a falta confirmada, baixa ou falta justificada e marca `AUS`. O fecho recusa baixa pendente. Quem revê a própria baixa recebe 403. Vencimento e custo ficam em cêntimos; a UI converte euros sem float.
- Prova: `tests/invariants/rh.test.ts`.
