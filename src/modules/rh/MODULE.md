# MODULE.md — Contrato Local do Módulo Equipa, Escala & Ponto

> Id `mod_rh`. Rota prevista `/rh`. Nesta fase não há rota registada nem função exportada.

## 1. Responsabilidade
Colaboradores, escala, férias, trocas, ponto e fecho. Não envia mensagens nem publica o custo da folha por conta própria.

Nesta fase quem escreve `staff_logins` e `staff_sessions` é `src/core/auth`, para a prova do ADR-0002. `repo.ts` não tem SQL, para não haver dois escritores das mesmas tabelas.

## 2. ADRs que Governam este Módulo
- `ADR-0002`
- `ADR-0003`
- `ADR-0004`
- `ADR-0007`

## 3. Tabelas Próprias (Escrita exclusiva deste módulo)
- `staff`
- `staff_logins`
- `staff_sessions`
- `password_links`
- `scale_months`
- `scale_cells`
- `scale_revisions`
- `vacation_requests`
- `shift_swaps`
- `staff_absences`
- `attendance_records`
- `overtime_requests`
- `timesheet_closings`
- `timesheet_closing_lines`
- `timesheet_adjustments`

## 4. Contrato Público (`service.ts`)
Nenhuma função exportada nesta fase.

## 5. Dependências de Outros Módulos (somente via `service.ts`)
- `mod_rececao` — enfileira notificações de escala/férias/trocas (só via `service.ts`, ainda sem função)
- `mod_financeiro` — publica custo estimado da folha fechada (só via `service.ts`, ainda sem função)

## 6. Permissões Atómicas Utilizadas
- `rh.staff.view`
- `rh.staff.manage`
- `rh.staff.salary_view`
- `rh.scale.view`
- `rh.scale.manage`
- `rh.scale.edit_past`
- `rh.vacation.approve`
- `rh.swap.confirm`
- `rh.attendance.manage`
- `rh.overtime.approve`
- `rh.timesheet.close`

## 7. Regras de Negócio & Testes de Invariante
- Nenhuma regra de domínio nesta fase.
- As travas da fundação ficam em `tests/invariants/`, sem importar este `service.ts`.
