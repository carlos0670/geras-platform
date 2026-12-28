# MODULE.md — Contrato Local do Módulo Visão Geral

> Id `mod_visao_geral`. Rota `/visao-geral` em `src/routes/visao-geral.tsx`, composta por `VisaoGeralPage.tsx`. Não tem tabelas.

## 1. Responsabilidade
Painel do turno: urgências primeiro (idade, responsável e ação direta), indicadores agrupados clínico/operação/financeiro/pessoal, alertas abertos, ocupação reconciliada camas/quartos, escalados/presentes e caixa/fechos. Não escreve noutros domínios e não lê as tabelas deles.

Os euros, a percentagem e a temperatura aparecem na UI. A base continua em cêntimos, pontos base e décimos. Datas em português. O ecrã não mostra nomes de permissões nem identificadores.

## 2. ADRs que Governam este Módulo
- `ADR-0001` (§1 Monólito Modular, §2 Isolamento, §3 RBAC)

## 3. Tabelas Próprias (Escrita exclusiva deste módulo)
Nenhuma.

## 4. Contrato Público (`service.ts`)
- `readShiftPanel` — painel do turno da sessão, depois de `dashboard.view`

## 5. Dependências de Outros Módulos (somente via `service.ts`)
- `clinica.listResidents` / `listAlerts` / `readNursing` / `readHandoverView`
- `rececao.readGate` / `readVisits`
- `estrutura.readMap` / `readOrders`
- `rh.readScale` / `readAttendance` / `readVacations`
- `financeiro.readCashflow` / `readStock` / `readBilling`
- `gestao.readFacilityIdentity` / `readClinicalSettings`
- `pda.readFieldBoard` / `readPersonalDesk`

Cada chamada só acontece se a sessão já tem a permissão que esse serviço exige. Um 403 dessa fatia omite o indicador. O PDA de quiosque não entra: exige aparelho, não a sessão de secretaria.

## 6. Permissões Atómicas Utilizadas
`dashboard.view` abre a rota. As restantes permissões ficam nos serviços chamados e não aparecem no ecrã.

## 7. Regras de Negócio & Testes de Invariante
- Sem sessão `work`, `/visao-geral` vai para `/login`. Sem `dashboard.view`, a rota responde 403.
- O login continua na primeira rota acessível. Quem tem `dashboard.view` entra aqui porque o item é o primeiro do menu. Quem não tem segue para a rota seguinte.
- Não há SQL neste módulo. Não há leitura de `repo.ts` alheio.
- Utente com saída aberta mostra Fora; ao fechar, Voltou. Colaborador e visita no lar mostram No lar; ao sair, Saiu.
- Prova: `tests/invariants/visao-geral.test.ts`.
