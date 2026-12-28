# Matriz RBAC — Permissões Atómicas (G.E.R.A.S.)

Regida pelo **ADR-0001 (§3)**: a permissão atómica (`dominio.recurso.acao`) é a **única fonte de verdade** tanto na interface quanto no servidor. Os 9 perfis abaixo são *templates* iniciais atribuíveis e ajustáveis por lar em **Configuração do Lar → Acessos, PDA & Integrações**.

---

## 1. Perfis Iniciais (Templates)
1. `admin` — Administrador do Sistema (acesso total; proteção contra remoção do último admin).
2. `direcao` — Direção Técnica (clínica, gestão operacional, escala, aprovações de compras e RH).
3. `enfermagem` — Enfermagem (clínica, medicação, vitais, SOAP, alertas).
4. `aad` — Ação Direta / Cuidadores (PDA de campo, reporte de manutenção, área pessoal).
5. `rececao` — Receção & Portaria (portaria, visitas, comunicação básica).
6. `financeiro` — Financeiro & Administrativo (contratos, faturação, cobranças, compras, stock, caixa).
7. `manutencao` — Manutenção (pisos/ocupação sem dados clínicos sensíveis, ordens de manutenção, retirada de insumos).
8. `chefia_cuidados` — Cuidadora Responsável (herda `aad` + visão geral do turno + gestão de tickets do setor de cuidados).
9. `rh` — Recursos Humanos (gestão completa de equipa, escala, férias, trocas, presenças, horas extra, fecho de folha e tickets do setor RH).

*(Todo colaborador autenticado tem automaticamente acesso à sua própria `/pessoal` para consultar a sua escala, pedir/alterar férias próprias, ver o seu registo de presenças e gerir o seu PIN de PDA.)*

---

## 2. Catálogo de Permissões × Templates Iniciais

Legenda: `✓` ativo por omissão · `⚙` configurável no painel (ex.: aprovador de horas extras) · `—` inativo por omissão.

| Permissão Atómica | Descrição | Admin | Direção | Enf. | AAD | Receção | Financ. | Manut. | Chefia Cuid. | RH |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Visão Geral** | | | | | | | | | | |
| `dashboard.view` | Ver painel de visão geral do turno | ✓ | ✓ | ✓ | — | ✓ | ✓ | ✓ | ✓ | ✓ |
| **Utentes & Clínica** | | | | | | | | | | |
| `clinica.resident.view` | Consultar ficha de utentes e familiares | ✓ | ✓ | ✓ | — | ✓ | ✓ | — | — | — |
| `clinica.resident.write` | Admitir/editar utentes e familiares | ✓ | ✓ | — | — | — | — | — | — | — |
| `clinica.resident.watch` | Ativar/desativar vigilância do utente | ✓ | ✓ | ✓ | — | — | — | — | — | — |
| `clinica.nursing.view` | Consultar enfermaria (meds, vitais, SOAP) | ✓ | ✓ | ✓ | — | — | — | — | — | — |
| `clinica.meds.write` | Prescrever, administrar, recusar ou mover medicação | ✓ | ✓ | ✓ | — | — | — | — | — | — |
| `clinica.vitals.write` | Registar sinais vitais | ✓ | ✓ | ✓ | — | — | — | — | — | — |
| `clinica.note.write` | Criar/editar rascunhos SOAP e publicar (modo simplificado) | ✓ | ✓ | ✓ | — | — | — | — | — | — |
| `clinica.note.sign` | Assinar nota SOAP (torna imutável) e criar adendas | ✓ | — | ✓ | — | — | — | — | — | — |
| `clinica.note.validate` | Validar nota SOAP assinada (modo formal) | ✓ | ✓ | — | — | — | — | — | — | — |
| `clinica.alert.view` | Ver alertas clínicos | ✓ | ✓ | ✓ | — | — | — | — | — | — |
| `clinica.alert.resolve` | Marcar alertas como vistos/resolvidos | ✓ | ✓ | ✓ | — | — | — | — | — | — |
| `clinica.handover.write` | Rever e aprovar passagem de turno | ✓ | ✓ | ✓ | — | — | — | — | — | — |
| **Operação em Campo (PDA)** | | | | | | | | | | |
| `pda.record.create` | Aceder ao Modo PDA e registar cuidados/fotos | ✓ | ✓ | ✓ | ✓ | — | — | — | ✓ | — |
| **Receção & Famílias** | | | | | | | | | | |
| `rececao.portaria.manage` | Abrir/fechar passagens na folha do dia (Portaria) | ✓ | ✓ | — | — | ✓ | — | — | — | — |
| `rececao.visit.view` | Ver visitas e aba Pendentes | ✓ | ✓ | — | — | ✓ | — | — | — | — |
| `rececao.visit.manage` | Aprovar, recusar e registar visitas sem marcação | ✓ | ✓ | — | — | ✓ | — | — | — | — |
| `rececao.family.communicate` | Enviar mensagens no canal familiar e relatórios | ✓ | ✓ | — | — | — | — | — | — | — |
| **Instalações & Manutenção** | | | | | | | | | | |
| `estrutura.floors.view` | Ver mapa de pisos, quartos e ocupação (sem clínica) | ✓ | ✓ | ✓ | — | ✓ | ✓ | ✓ | — | — |
| `estrutura.equipment.manage` | Registar/editar equipamentos do lar | ✓ | ✓ | — | — | — | — | ✓ | — | — |
| `maintenance.order.create` | Reportar avaria e abrir ordem de manutenção | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — |
| `maintenance.order.manage` | Assumir, executar, associar custos e concluir ordens | ✓ | ✓ | — | — | — | — | ✓ | — | — |
| **Equipa & RH** | | | | | | | | | | |
| `rh.staff.view` | Consultar lista e fichas de colaboradores | ✓ | ✓ | — | — | — | ✓ | — | — | ✓ |
| `rh.staff.manage` | Admitir, editar, desativar colaboradores e anexos | ✓ | ✓ | — | — | — | — | — | — | ✓ |
| `rh.staff.salary_view` | Ver/editar campo opcional de vencimento base | ✓ | ✓ | — | — | — | ✓ | — | — | ✓ |
| `rh.scale.view` | Consultar escala mensal da equipa | ✓ | ✓ | ✓ | — | ✓ | ✓ | — | — | ✓ |
| `rh.scale.manage` | Editar mês seguinte, publicar e editar até 3 dias atrás | ✓ | ✓ | — | — | — | — | — | — | ✓ |
| `rh.scale.edit_past` | Retificar escala com mais de 3 dias atrás (ciclo aberto) | ✓ | ✓ | — | — | — | — | — | — | ✓ |
| `rh.vacation.approve` | Aprovar, recusar e alterar férias futuras | ✓ | ✓ | — | — | — | — | — | — | ✓ |
| `rh.swap.view_all` | Ver todas as trocas de turno do lar (configurável) | ✓ | ✓ | — | — | — | — | — | — | ✓ |
| `rh.swap.confirm` | Confirmar trocas de turno aceites | ✓ | ✓ | — | — | — | — | — | — | ✓ |
| `rh.attendance.manage` | Consultar ponto e fazer retificação manual auditada | ✓ | ✓ | — | — | — | ✓ | — | — | ✓ |
| `rh.overtime.approve` | Aprovar/recusar horas extra pendentes (configurável) | ✓ | ⚙ | — | — | — | ⚙ | — | — | ✓ |
| `rh.timesheet.close` | Rever, fechar folha mensal (corte dia 20) e exportar | ✓ | ✓ | — | — | — | ✓ | — | — | ✓ |
| **Financeiro & Insumos** | | | | | | | | | | |
| `financeiro.contract_template.manage` | Criar/editar modelos de regras de contrato | ✓ | ✓ | — | — | — | ✓ | — | — | — |
| `financeiro.contract.manage` | Criar/editar contratos de utentes e mensalidades | ✓ | ✓ | — | — | — | ✓ | — | — | — |
| `financeiro.charge.manage` | Lançar/editar extras pendentes na conta do utente | ✓ | ✓ | — | — | — | ✓ | — | — | — |
| `financeiro.invoice.view` | Consultar faturas e conta corrente de utentes | ✓ | ✓ | — | — | — | ✓ | — | — | — |
| `financeiro.invoice.issue` | Gerar/emitir faturas, estornar (nota de crédito) e registar pagamentos | ✓ | ✓ | — | — | — | ✓ | — | — | — |
| `financeiro.whatsapp.notify` | Disparar manualmente aviso de fatura/atraso no WhatsApp | ✓ | ✓ | — | — | — | ✓ | — | — | — |
| `financeiro.stock.view` | Consultar catálogo e saldos de stock do lar | ✓ | ✓ | ✓ | — | — | ✓ | ✓ | — | — |
| `financeiro.stock.consume` | Registar saída de insumos (piso / ordem manutenção) | ✓ | ✓ | ✓ | — | — | ✓ | ✓ | — | — |
| `financeiro.stock.manage` | Registar itens de stock, mínimos e ajustes auditados | ✓ | ✓ | — | — | — | ✓ | — | — | — |
| `financeiro.purchase.request` | Criar pedido de orçamento/compra de insumos | ✓ | ✓ | — | — | — | ✓ | ✓ | — | — |
| `financeiro.purchase.approve` | Aprovar ou recusar pedidos de compra (Etapa 1 → 2) | ✓ | ✓ | — | — | — | — | — | — | — |
| `financeiro.bill.manage` | Registar faturas de fornecedores, entrada de stock e pagamentos | ✓ | ✓ | — | — | — | ✓ | — | — | — |
| `financeiro.cashflow.view` | Ver painel de fluxo de caixa e custos por área | ✓ | ✓ | — | — | — | ✓ | — | — | — |
| **Configuração do Lar** | | | | | | | | | | |
| `config.facility.manage` | Editar dados do lar, identidade visual (cores/logo) e feriados | ✓ | ✓ | — | — | — | — | — | — | — |
| `config.spaces.manage` | Gerir tipos de piso, pisos, tipos de quarto e quartos | ✓ | ✓ | — | — | — | — | — | — | — |
| `config.pricing.manage` | Gerir tipos de utente, matriz de mensalidades e extras padrão | ✓ | ✓ | — | — | — | ✓ | — | — | — |
| `config.clinical_mode.manage` | Alternar modo SOAP (Formal vs. Simplificado) e limiares clínicos | ✓ | — | — | — | — | — | — | — | — |
| `config.rbac.manage` | Gerir perfis, permissões atómicas e aprovadores de horas extras | ✓ | — | — | — | — | — | — | — | — |
| `config.devices.manage` | Autorizar/recusar aparelhos PDA e quiosques de ponto | ✓ | — | — | — | — | — | — | — | — |
| `config.integrations.manage` | Configurar chaves cifradas de Pagamentos, Fiscal e WhatsApp | ✓ | — | — | — | — | — | — | — | — |
| `config.audit.view` | Consultar registo de auditoria (`audit_log`) | ✓ | ✓ | — | — | — | — | — | — | — |
| **Tickets & Coordenação** | | | | | | | | | | |
| `tickets.create` | Abrir novos tickets internos e de coordenação | ✓ | ✓ | ✓ | — | ✓ | ✓ | ✓ | ✓ | ✓ |
| `tickets.own_sector.view` | Ver fila de tickets e sub-tarefas do próprio setor | ✓ | ✓ | ✓ | — | ✓ | ✓ | ✓ | ✓ | ✓ |
| `tickets.own_sector.manage` | Assumir, comentar e concluir sub-tarefas do próprio setor | ✓ | ✓ | ✓ | — | ✓ | ✓ | ✓ | ✓ | ✓ |
| `tickets.all.view` | Ver todos os tickets, setores e indicações do lar | ✓ | ✓ | — | — | — | — | ✓ | — | — |
| `tickets.admin` | Gerir templates, cancelar ou confirmar fecho em substituição | ✓ | ✓ | — | — | — | — | — | — | — |
