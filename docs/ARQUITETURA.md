# Arquitetura & Regras de Negócio — G.E.R.A.S.

Fotografia oficial da arquitetura, dos 7 domínios, das máquinas de estado e das regras de negócio do **G.E.R.A.S.** (versão inicial `0.1.0`, meta de lançamento `1.0.0`).
Para o histórico de decisões e alternativas rejeitadas, consulte `docs/adr/INDEX.md`.

---

## 1. Visão Geral & Stack

- **Arquitetura:** Monólito Modular com rotas reais por domínio (substitui o snapshot monolítico `getWorkspace` do protótipo legado `0.5.0`).
- **Stack:** React 19, TanStack Start / Router, Tailwind CSS 4, PostgreSQL (`pg`), Zod, TypeScript strict.
- **Multi-tenancy:** Isolamento estrito por `facility_id` em todas as tabelas de negócio.
- **Branding / White-Label:** Paleta padrão *Pinheiro Manso* definida em `src/ui/tokens.css` e `src/config/theme.config.ts`, sobrescritível por lar em **Configuração do Lar → Dados do Lar & Identidade** (cores e logotipo).
- **Armazenamento de Ficheiros (`StorageAdapter`):** Interface única (`put`, `get`, `delete`, `getSignedUrl`), arrancando em disco local (`STORAGE_DRIVER=local`) e alternável para Cloudflare R2 / S3 via `.env`.
- **Agendador Interno (Scheduler):** Executa rotinas periódicas idempotentes (rascunhos de passagem de turno, relatórios familiares, geração de faturas em lote, marcação de atrasos, alertas de stock mínimo e processamento da fila de webhooks).

---

## 2. Estrutura de Diretórios

```text
src/
├── config/                # env.ts (Zod), theme.config.ts (white-label defaults)
├── core/                  # db/, auth/, rbac/, middleware/, audit/, storage/, crypto/, scheduler/
├── ui/                    # tokens.css, Btn, Field, DataTable, StatusBadge, Sheet, Notice, AppShell
└── modules/
    ├── gestao/            # Configuração do Lar, Espaços, Preçário, RBAC, Aparelhos PDA, Integrações
    ├── estrutura/         # Mapa de Pisos/Ocupação, Ordens de Manutenção, Equipamentos
    ├── clinica/           # Utentes, Familiares, Medicação, Vitais, Alertas, SOAP, Passagem de Turno
    ├── pda/               # /pda, /pda-kiosk, Estruturador de relatos, Sync offline (IndexedDB)
    ├── rececao/           # Portaria, Visitas (inclui Pendentes), Famílias & Canal, WhatsApp queue
    ├── rh/                # Colaboradores, Escala, Trocas, Férias, Feriados, Ponto, Extras, Fecho Mensal
    └── financeiro/        # Regras de Contrato, Contratos, Faturação, Pagamentos, Insumos, Compras, Caixa
```

Dentro de cada módulo em `src/modules/<dominio>/`:
- `MODULE.md` — contrato local (tabelas próprias, regras, rotas e ADRs aplicáveis)
- `schemas.ts` — schemas Zod e DTOs
- `rules.ts` — funções puras de negócio (testáveis sem base de dados)
- `repo.ts` — queries SQL filtradas por `facility_id` (privado ao módulo)
- `service.ts` — casos de uso transacionais e API pública para outros módulos
- `routes/` e `components/` — vistas e componentes do domínio

---

## 3. Grelha Oficial de Menus e Submenus

Sidebar limpa com **7 menus principais**, mais **2 acessos utilitários** fora da lista de módulos:

| Menu Principal | Rota Base | Submenus (Abas / Vistas) |
| :--- | :--- | :--- |
| **1. Visão Geral** | `/visao-geral` | Painel do Turno (KPIs, alertas abertos, ocupação, movimentos do dia) |
| **2. Utentes & Clínica** | `/clinica` | Utentes · Enfermaria · Alertas · Passagem de Turno |
| **3. Receção & Famílias** | `/rececao` | Portaria · Visitas *(inclui aba "Pendentes" e Walk-in)* · Famílias & Canal |
| **4. Instalações & Manutenção** | `/estrutura` | Mapa de Pisos & Ocupação · Ordens de Manutenção · Equipamentos |
| **5. Equipa & RH** | `/rh` | Colaboradores · Escala & Trocas · Férias & Ausências · Ponto & Fecho Mensal |
| **6. Financeiro & Insumos** | `/financeiro` | Contratos & Regras · Faturação & Recebimentos · Insumos & Stock · Compras & Contas a Pagar · Fluxo de Caixa |
| **7. Configuração do Lar** | `/configuracao` | Dados do Lar & Identidade · Espaços & Alojamento · Tipos de Utente & Preçário · Clínica & RH · Acessos, PDA & Integrações |

**Acessos utilitários (fora da lista de módulos):**
- **Atalho fixo no rodapé da sidebar:** *"Abrir Modo PDA"* (`/pda`) — visível apenas para quem possui `pda.record.create`.
- **Avatar no topo direito:** *"Página Pessoal"* (`/pessoal`) — escala própria, pedidos de férias, registo de ponto próprio e definição do PIN do PDA.
- **Ecrã de Login:** atalho dedicado para **Modo Quiosque PDA** (`/pda-kiosk`) e **Terminal de Ponto** (`/ponto-kiosk`).

---

## 4. Regras de Negócio Consolidadas por Domínio

### 4.1 Núcleo, Sessão & Configuração do Lar (`core` + `gestao`)
- **Expiração de sessão:** 20 minutos deslizantes no painel desktop (configurável por lar); **5 minutos fixos** no PDA dos cuidadores (`/pda` e `/pda-kiosk`).
- **Rascunho automático local:** formulários longos (notas SOAP, passagem de turno, admissão) guardam rascunho em `sessionStorage` isolado por `staff_id + rota`, restaurável após reautenticação.
- **Política de senhas e bloqueio:** mínimo 8 caracteres (maiúscula, minúscula, número, símbolo), hash `scrypt`, 5 tentativas falhadas bloqueiam a conta por 15 minutos. Proibido desativar ou remover privilégio do último `admin` ativo.
- **Modo dev / testes:** desligado por omissão (`fail-closed`). Só ativa se `ENABLE_DEV_AUTH=true` em ambiente não produtivo. Sem `switchBadge` privilegiado.
- **Espaços & Alojamento:** configuráveis por lar (`floor_types` com `allows_residents`, `floors`, `room_types` com lotação padrão, `rooms`). Pisos com `allows_residents = false` (ex.: Piso 0 / Serviço) nunca admitem alojamento de utentes.
- **Tipos de Utente & Preçário:** o lar cadastra `resident_types` (ex.: Autónomo, Semi-dependente, Dependente Total) e a matriz `pricing_matrix` (`room_type_id × resident_type_id` → mensalidade base em cêntimos), além de um catálogo de extras padrão (`extra_service_catalog`).
- **Integrações cifradas:** credenciais de WhatsApp, `PaymentGatewayAdapter` e futuro `FiscalAdapter` são guardadas cifradas em repouso (AES-256-GCM) em `facility_integrations`. A UI exibe apenas os últimos 4 caracteres.

### 4.2 Instalações & Manutenção (`estrutura`)
- **Abertura universal:** qualquer colaborador autenticado (Painel ou PDA) com permissão `maintenance.order.create` pode reportar uma avaria e abrir uma ordem de manutenção (anexando foto opcional).
- **Vínculo obrigatório:** toda ordem vincula-se a um Piso, Quarto ou Equipamento.
- **Custo real consolidado:** ao concluir a ordem, o custo total equivale à soma dos insumos retirados do stock para a ordem + fatura de prestador externo (quando houver).

### 4.3 Utentes & Clínica (`clinica`)
- **Ficha completa:** persiste NIF, SNS, documento civil, regime, tipo de utente, quarto e familiares. Contratos ativos exigem exatamente um familiar marcado como `is_financial_responsible = true`.
- **Limiares de sinais vitais:** configuráveis por lar em `facility_settings` (padrões: TA sistólica ≥ 160 ou < 90, diastólica ≥ 110, glicemia ≥ 180 ou < 70, temperatura ≥ 37.8 °C) + palavras-chave críticas (queda, convulsão, falta de ar, sangramento, não responde, dor forte) → abrem `alerts` automaticamente.
- **Notas SOAP (2 modos configuráveis pelo Admin):**
  - **Formal (padrão):** `rascunho → assinada` (imutável; correções apenas via `clinical_note_addenda`) `→ validada` (Direção Técnica).
  - **Simplificado:** `rascunho → publicada` (dispensa validação obrigatória da Direção, mantendo autor e auditoria).
- **Medicação:** administrar/recusar grava `care_events`; remover prescrição move o registo para `med_history` (nunca `DELETE`).
- **Passagem de turno:** agendador cria rascunho automático nos horários configurados (ex.: 07h, 15h, 23h) a partir dos `care_events` do turno.

### 4.4 Operação em Campo — PDA (`pda`)
- **Quiosque sem colisão:** exige seleção do cuidador (lista de ativos do lar) ANTES do PIN de 4 dígitos.
- **Bloqueio por colaborador:** 5 tentativas erradas bloqueiam apenas o colaborador por 15 minutos (nunca o telemóvel inteiro).
- **Fila offline idempotente:** relatos nascem com `client_event_uuid` em `IndexedDB`; o servidor deduplica por `(facility_id, client_event_uuid)`.
- **Evidência fotográfica:** fotos são gravadas via `StorageAdapter` em `attachments` ligadas ao `care_event` ou `alert`.

### 4.5 Receção, Visitas & Comunicação (`rececao`)
- **Visitas unificadas:** pedidos pendentes ficam na aba *"Pendentes"* de **Visitas** com aprovação/recusa direta (elimina o antigo ecrã isolado `Pedidos`).
- **Portaria sincronizada:** abrir passagem na Portaria promove visita aprovada para `entrou` (ou cria *walk-in*); fechar muda para `saiu`. Para colaboradores, abrir/fechar passagem na Portaria cria/fecha automaticamente `attendance_records` com origem `portaria`.
- **WhatsApp *Queue-First*:** todo POST assinado (HMAC SHA-256) grava primeiro em `whatsapp_inbound_queue` (deduplicado por `wamid`) antes de devolver HTTP `200`. O processamento corre com *retry* controlado.

### 4.6 Equipa, Escala, Ponto & Fecho Mensal (`rh`)
- **Escala planeada:** turnos `M|T|N|D|G|DSR|DSC`. Mês seguinte editável e publicável.
- **Edição retroativa da Escala (3 camadas):**
  1. *Ciclo aberto — até 3 dias atrás (configurável):* edição permitida com motivo obrigatório e histórico salvo em `scale_revisions`.
  2. *Ciclo aberto — mais de 3 dias atrás:* exige permissão `rh.scale.edit_past`, motivo obrigatório e marca *"Retificado"* na grelha e no fecho de ponto.
  3. *Ciclo fechado:* bloqueio total. Correções posteriores entram como linha de acerto (`timesheet_adjustments`) no ciclo aberto seguinte.
- **Férias unificadas & remarcação futura:** regra PT (22 dias úteis/ano; pró-rata `min(20, meses*2)`; dois saldos). Aprovação em transação única (estado + desconto de saldo + `scale_cell` + auditoria + WhatsApp). Pedidos aprovados podem ser remarcados ou cancelados enquanto as datas forem futuras (`data > hoje`), recalculando automaticamente a diferença de saldo e limpando/remarcando `scale_cell`.
- **Trocas de turno atómicas:** confirmar troca (`proposta → aceite → confirmada`) reescreve `scale_cell` dos dois colaboradores na mesma transação.
- **Ponto híbrido (`attendance_records`):** suporta Quiosque com PIN, Portaria e retificação manual auditada pela Direção (motivo obrigatório, preservando timestamp original).
- **Ciclo de Fecho configurável (padrão dia 20):** `payroll_cutoff_day` configurável no lar (padrão `20`). Ex.: folha de Dezembro apura `21/11` a `20/12`; eventos a partir de `21/12` entram automaticamente no ciclo de Janeiro.
- **Cálculos automáticos:** tolerância configurável de atraso/saída (padrão 10 min), janela noturna (padrão 22h–07h), domingos e feriados (`facility_holidays`, incluindo feriado municipal).
- **Aprovação de Horas Extras (`overtime_requests`):** detetadas automaticamente em estado `pendente_aprovacao`. Exigem decisão explícita (`aprovada`, `aprovada_parcial` ou `rejeitada` com motivo) por utilizador com permissão `rh.overtime.approve` (perfis aprovadores escolhidos pelo Admin em *Configuração do Lar → Clínica & RH*). Proibida autoaprovação (exceto último admin auditado). A folha NÃO fecha enquanto existir hora extra pendente no período. Destino configurável (pagamento na folha [padrão] ou banco de horas).
- **Saída do fecho:** snapshot imutável (`timesheet_closings` + `timesheet_closing_lines`), exportação CSV/Excel/PDF para contabilidade e custo estimado usando campo opcional `base_salary_cents` da ficha do colaborador.

### 4.7 Financeiro, Contratos, Insumos & Compras (`financeiro`)
- **Modelos de Contrato (`contract_templates`):** padrões reutilizáveis definindo mensalidade antecipada (padrão) ou vencida, extras no mês seguinte (padrão) ou fatura separada, regra de admissão/alta a meio do mês (`pro_rata_diario`, `quinzenal`, `mes_inteiro`), dia de vencimento e enquadramento de IVA padrão.
- **Contrato do Utente (`resident_contracts`):** ao admitir, seleciona-se Modelo + Quarto + Tipo de Utente → preenche automaticamente a mensalidade da `pricing_matrix`, permitindo override manual pelo Financeiro (com motivo).
- **Lançamentos Extras (`resident_charges`):** despesas extra manuais (fraldas, medicação, fisioterapia, transporte) ficam `pendente` até entrarem na próxima fatura (`faturado`).
- **Faturação & Imutabilidade (`invoices` + `invoice_lines`):**
  - Valores em cêntimos (`BIGINT`), taxas de IVA configuráveis por linha (`tax_rate_bps` + `exemption_reason`).
  - Numeração sequencial sem saltos por série/ano/lar.
  - Após `emitida`, a fatura é imutável; correções ocorrem via nota de crédito/estorno (`anulada`).
  - Fase 1 opera via `InternalFiscalAdapter`; `FiscalAdapter` preparado para motor certificado AT/SAF-T.
- **Pagamentos & Avisos (`payments`):** suporta pagamentos parciais e conciliação via `PaymentGatewayAdapter` (webhook *queue-first*). Notificação de fatura emitida ou em atraso no WhatsApp é disparada **manualmente com 1 clique** pelo Financeiro/Direção.
- **Insumos & Stock Geral (`supply_items` + `stock_movements`):** Fase 1 controla o stock geral do lar (Clínico, Higiene, Limpeza, Alimentação, Manutenção). Saldo atual é sempre auditável via ledger `stock_movements`. Saídas obrigam destino (Piso/Operação, Ordem de Manutenção ou Ajuste auditado). Stock ≤ `min_stock` gera alerta automático.
- **Compras em 2 etapas (`purchase_requests` → `supplier_bills`):**
  1. Pedido de orçamento (`rascunho → pendente_aprovacao`) → aprovação ou recusa da Direção (`aprovado` / `rejeitado`).
  2. Registo da fatura do fornecedor (`supplier_bills`) com anexo obrigatório → transação única dá entrada no stock, recalcula custo médio ponderado e cria conta a pagar.

---

## 5. Máquinas de Estado Principais

| Entidade | Estados | Transições válidas | Trava / Efeito |
| :--- | :--- | :--- | :--- |
| `vacation_requests` | `pedido`, `aprovado`, `recusado`, `cancelado` | `pedido → aprovado \| recusado \| cancelado`; `aprovado → cancelado` (só datas futuras) | Transação única com saldo + `scale_cell` + WhatsApp. |
| `shift_swaps` | `proposta`, `aceite`, `recusada`, `confirmada` | `proposta → aceite \| recusada`; `aceite → confirmada` | `confirmada` reescreve `scale_cell` dos dois colaboradores. |
| `overtime_requests` | `pendente_aprovacao`, `aprovada`, `aprovada_parcial`, `rejeitada` | `pendente_aprovacao → aprovada \| aprovada_parcial \| rejeitada` | Bloqueia fecho do ciclo enquanto houver pendentes; sem autoaprovação. |
| `timesheet_closings` | `aberto`, `em_revisao`, `fechado` | `aberto ↔ em_revisao → fechado` | `fechado` congela snapshot e bloqueia edições no período. |
| `invoices` | `rascunho`, `emitida`, `paga_parcial`, `paga`, `em_atraso`, `anulada` | `rascunho → emitida`; `emitida → paga_parcial \| paga \| em_atraso \| anulada`; `paga_parcial/em_atraso → paga \| anulada` | Imutável após `emitida`; `anulada` gera nota de crédito. |
| `purchase_requests` | `rascunho`, `pendente_aprovacao`, `aprovado`, `rejeitado`, `faturado`, `cancelado` | `rascunho → pendente_aprovacao → aprovado \| rejeitado`; `aprovado → faturado` | `faturado` cria `supplier_bills` + entrada em `stock_movements`. |
| `maintenance_orders` | `aberta`, `em_curso`, `concluida`, `cancelada` | `aberta → em_curso \| cancelada`; `em_curso → concluida \| cancelada` | `concluida` consolida custo de insumos + prestador. |
| `clinical_notes` | `rascunho`, `assinada`, `validada`, `publicada` | Formal: `rascunho → assinada → validada`; Simplificado: `rascunho → publicada` | Imutável após `assinada`/`publicada`; correções via adenda. |
| `visits` | `pedido`, `aprovado`, `recusado`, `entrou`, `saiu`, `cancelado` | `pedido → aprovado \| recusado \| cancelado`; `aprovado → entrou \| cancelado`; `entrou → saiu` | Sincroniza com `gate_passes` na Portaria. |
