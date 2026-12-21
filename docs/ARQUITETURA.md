# Arquitetura & Regras de Negócio — G.E.R.A.S.

Fotografia única e atual da arquitetura, dos 9 módulos, das máquinas de estado e das regras de negócio do **G.E.R.A.S.** (baseline pré-produção `0.1.0+`, meta `1.0.0`).
Para as decisões fundacionais e alternativas rejeitadas, consulte [docs/adr/0001-arquitetura-consolidada.md](./adr/0001-arquitetura-consolidada.md).

---

## 1. Visão Geral & Stack

- **Arquitetura:** Monólito Modular com rotas reais por domínio.
- **Stack:** React 19, TanStack Start / Router, Tailwind CSS 4, PostgreSQL (`pg`), Zod, TypeScript strict.
- **Multi-tenancy:** Isolamento estrito por `facility_id` em todas as tabelas de negócio e queries SQL. Em produção, cada lar corre na sua própria base de dados.
- **Branding / White-Label:** Paleta padrão *Pinheiro Manso* em `src/ui/tokens.css` e `src/config/theme.config.ts`, sobrescritível por lar em **Configuração do Lar → Dados do Lar & Identidade**.
- **Armazenamento (`StorageAdapter`):** Interface única (`put`, `get`, `delete`, `getSignedUrl`), com driver local (`STORAGE_DRIVER=local`) ou Cloudflare R2 / S3 via `.env`.
- **Camada de QA (`src/core/qa/`):** Exclusiva de desenvolvimento/teste (`BUILD_QA_LAYER=true` + `ENABLE_DEV_AUTH=true`), removida fisicamente do build de produção (`BUILD_QA_LAYER=false`). Modo *"Ver como"* usa cookie `HttpOnly` `geras_qa_origin`, sem alterar tabelas de negócio.
- **Agendador Interno (Scheduler):** *(planeado)* — executará rotinas periódicas idempotentes (passagem de turno, relatórios familiares, faturação, atrasos, alertas de stock mínimo e fila de webhooks).

---

## 2. Estrutura de Diretórios

```text
src/
├── config/                # env.ts (Zod), theme.config.ts (white-label defaults)
├── core/                  # audit/, auth/, crypto/, db/, qa/, rbac/, storage/
├── ui/                    # tokens.css, Btn, Field, DataTable, StatusBadge, Sheet, Notice, AppShell
└── modules/
    ├── visao-geral/       # Painel do turno (KPIs, alertas abertos, ocupação, movimentos do dia)
    ├── gestao/            # Configuração do Lar, Espaços, Preçário, RBAC, Aparelhos PDA, Integrações
    ├── estrutura/         # Mapa de Pisos/Ocupação, Ordens de Manutenção, Equipamentos
    ├── clinica/           # Utentes (inclui regime de estadia), Familiares, Medicação, Vitais, Alertas, SOAP, Passagem de Turno
    ├── pda/               # /pda, /pda-kiosk, /pessoal, Sync offline (IndexedDB)
    ├── rececao/           # Portaria (3 secções), Visitas (com Pendentes), Famílias & Canal, WhatsApp queue
    ├── rh/                # Colaboradores, Escala A4, Trocas, Férias, Feriados, Baixas, Ponto, Extras, Fecho Mensal
    ├── financeiro/        # Modelos e Contratos, Faturação, Pagamentos, Stock Geral & Utentes, Compras, Caixa
    └── tickets/           # Tickets internos multi-setor, templates, sub-tarefas e privacidade por setor
```

Dentro de cada módulo em `src/modules/<dominio>/`:
- `MODULE.md` — contrato local (tabelas, regras, rotas)
- `schemas.ts` — schemas Zod e DTOs (público)
- `rules.ts` — funções puras de negócio, testáveis sem base de dados (público)
- `types.ts` — tipos públicos quando separados dos schemas (público)
- `service.ts` — casos de uso transacionais e API pública para outros módulos (público)
- `repo.ts` — queries SQL filtradas por `facility_id` (**privado ao módulo**)
- `routes/` e `components/` — vistas, server functions e componentes do domínio (`routes/` **privado ao módulo**)

---

## 3. Grelha Oficial de Menus e Submenus

| Menu Principal | Rota Base | Submenus (Abas / Vistas) |
| :--- | :--- | :--- |
| **1. Visão Geral** | `/visao-geral` | Painel do Turno (KPIs, alertas abertos, ocupação, movimentos do dia) |
| **2. Utentes & Clínica** | `/clinica` | Utentes · Enfermaria · Alertas · Passagem de Turno · Stock do Utente |
| **3. Receção & Famílias** | `/rececao` | Portaria (Colaboradores, Utentes, Visitas) · Visitas · Famílias & Canal |
| **4. Instalações & Manutenção** | `/estrutura` | Mapa de Pisos & Ocupação · Ordens de Manutenção · Equipamentos |
| **5. Equipa & RH** | `/rh` | Colaboradores · Escala & Trocas · Férias & Ausências · Ponto & Fecho Mensal |
| **6. Financeiro & Insumos** | `/financeiro` | Contratos & Regras · Faturação & Recebimentos · Insumos & Stock · Compras & Serviços · Fluxo de Caixa |
| **7. Tickets Internos** | `/tickets` | Fila por setor · Novo ticket (templates) · Detalhe com sub-tarefas e comentários |
| **8. Configuração do Lar** | `/configuracao` | Dados do Lar & Identidade · Espaços & Alojamento · Tipos de Utente & Preçário · Clínica & RH · Acessos, PDA & Integrações |

**Acessos utilitários:**
- **Rodapé da sidebar:** *"Abrir Modo PDA"* (`/pda`) — requer `pda.record.create`.
- **Avatar no topo direito:** *"Página Pessoal"* (`/pessoal`) — calendário mensal colorido por turno, feriados, distinção de faltas, pedidos de férias, ponto próprio e definição do PIN do PDA.
- **Ecrã de Login:** atalho para **Modo Quiosque PDA** (`/pda-kiosk`); **Terminal de Ponto** (`/ponto-kiosk`) *(planeado)*.

---

## 4. Regras de Negócio por Domínio

### 4.1 Núcleo, Sessão & Configuração (`core` + `gestao`)
- **Expiração de sessão:** 20 minutos deslizantes no desktop (configurável por lar); 5 minutos fixos no PDA.
- **Palavras-passe e bloqueio:** mínimo 8 caracteres (maiúscula, minúscula, número, símbolo), hash `scrypt`, 5 tentativas falhadas bloqueiam a conta por 15 minutos. Proibido desativar ou remover privilégio do último `admin` ativo.
- **Espaços & Preçário:** `floor_types` (`allows_residents`), `floors`, `room_types`, `rooms`, `resident_types`, `pricing_matrix` e `extra_service_catalog` (com `is_recurring_default`).
- **Integrações cifradas:** credenciais de WhatsApp, `PaymentGatewayAdapter` e `FiscalAdapter` cifradas com AES-256-GCM em `facility_integrations` (UI exibe apenas últimos 4 caracteres).

### 4.2 Instalações & Manutenção (`estrutura`)
- **Abertura universal:** qualquer colaborador com `maintenance.order.create` reporta avarias vinculadas a Piso, Quarto ou Equipamento.
- **Custo consolidado:** soma dos insumos retirados do stock + fatura de prestador externo.

### 4.3 Utentes & Clínica (`clinica`)
- **Regime de estadia (`stay_regime`):** `permanente` (exige quarto e matriz/contrato), `centro_dia` e `fim_de_semana` (permitem admissão sem quarto nem mensalidade obrigatória, com extras/serviços faturados em `resident_charges`).
- **Limiares vitais e alertas:** configuráveis por lar; palavras-chave críticas abrem `alerts` automaticamente.
- **Notas SOAP:** modo formal (`rascunho → assinada → validada`, com adendas imutáveis) ou simplificado (`rascunho → publicada`).
- **Medicação e Passagem de turno:** remoções vão para `med_history` (nunca `DELETE`). Rascunhos de passagem de turno gerados nos horários configurados.

### 4.4 Operação em Campo — PDA (`pda`)
- **Quiosque sem colisão:** exige seleção do cuidador antes do PIN de 4 dígitos; 5 erros bloqueiam apenas o colaborador por 15 minutos.
- **Offline idempotente:** relatos nascem com `client_event_uuid` em `IndexedDB`; servidor deduplica por `(facility_id, client_event_uuid)`.
- **Anexos:** gravados via `StorageAdapter` em `attachments`.

### 4.5 Receção, Portaria & Famílias (`rececao`)
- **Portaria em 3 secções:** *Colaboradores — Escala do dia* (hora manual opcional com justificação obrigatória `Europe/Lisbon` → `pendente_rh` até validação pelo RH; alerta imediato para entrada fora da escala), *Utentes* e *Visitas e Familiares*.
- **Visitas:** pedidos pendentes ficam na aba *"Pendentes"* de **Visitas**.
- **WhatsApp *Queue-First*:** valida assinatura HMAC e grava em `whatsapp_inbound_queue` antes de responder HTTP `200`.

### 4.6 Equipa, Escala, Ponto & Fecho (`rh`)
- **Colaboradores e Folha A4 vertical:** pesquisa por nome/crachá, filtros por perfil/função, turno padrão e estado, e **Folha de Presença** individual imprimível em A4 retrato para qualquer mês anterior respeitando `payroll_cutoff_day`.
- **Escala:** seletor horizontal compacto `[ ‹ ] · Mês Ano · [ › ]`, turnos `M|T|N|D|G|DSR|DSC`, visualização A4 horizontal para impressão, 3 camadas de edição retroativa (aberta até 3 dias, `rh.scale.edit_past`, e bloqueada em ciclo fechado).
- **Férias e Baixas:** férias (22 dias úteis/ano, remarcação futura atómica); baixas/faltas com comprovativo e aprovação pela Direção/RH (`staff_absences.status`).
- **Trocas e Ponto:** trocas atómicas (`proposta → aceite → confirmada`). Ponto híbrido (`ponto_kiosk`, `portaria`, `enfermaria`, `manual`), duração diária configurável por colaborador (`staff.daily_shift_minutes`, padrão `480`), e fila destacada `pendente_rh` para aprovação/ajuste de picagens manuais da portaria.
- **Fecho configurável (padrão dia 20):** exige aprovação explícita de `overtime_requests` sem autoaprovação (exceto último admin auditado) e aprovação/retificação de todos os registos `pendente_rh`, gerando snapshot imutável (`timesheet_closings` + `timesheet_closing_lines`).

### 4.7 Financeiro, Contratos, Insumos & Compras (`financeiro`)
- **Contratos, Recorrentes & Extras:** modelos reutilizáveis (`contract_templates`), contratos (`resident_contracts`), cobranças recorrentes por utente (`resident_recurring_charges`, pausa/reativação sem `DELETE`) e extras avulso (`resident_charges`).
- **Faturação imutável:** 3 sub-abas (`A faturar`, `Faturas emitidas`, `Extras e recorrentes`) com pré-visualização e emissão agrupada por utente (mensalidade base + recorrentes + extras selecionáveis em transação única). Valores em cêntimos (`BIGINT`), IVA em pontos base (`INTEGER`), numeração sequencial por série/ano/lar, `InternalFiscalAdapter` preparado para AT/SAF-T.
- **Stock Geral e de Utentes:** `supply_items` (`usage_scope`: `interno`, `utente`, `misto`) + `stock_movements` (inclui `saida_utente`). Inventário individual (`resident_inventory` + `resident_inventory_movements`) com propriedade `familia`, `farmacia_utente` ou `farmacia_lar`.
- **Compras & Serviços:** unifica fornecedores/prestadores categorizados, `purchase_requests` → `supplier_bills` (com categoria explícita e entrada em stock/custo médio ponderado quando aplicável), faturas de manutenção e despesas diretas/fixas (`energia`, `agua`, `servicos`, etc.) sem pedido prévio.

### 4.8 Tickets Internos (`tickets`)
- **Coordenação multi-setor:** templates (`ticket_templates`), sub-tarefas obrigatórias/opcionais por setor (`ticket_subtasks`), comentários gerais ou restritos ao setor (`ticket_comments`).
- **Integração com Manutenção:** template de avaria cria ordem de manutenção vinculada.
- **Privacidade:** cada setor vê apenas os tickets em que participa e os comentários do próprio setor (`tickets.all.view` para Direção/Admin).

---

## 5. Máquinas de Estado Principais

| Entidade | Estados | Transições válidas | Trava / Efeito |
| :--- | :--- | :--- | :--- |
| `vacation_requests` | `pedido`, `aprovado`, `recusado`, `cancelado` | `pedido → aprovado \| recusado \| cancelado`; `aprovado → cancelado` (datas futuras) | Transação única com saldo + `scale_cell` + WhatsApp. |
| `shift_swaps` | `proposta`, `aceite`, `recusada`, `confirmada` | `proposta → aceite \| recusada`; `aceite → confirmada` | `confirmada` reescreve `scale_cell` dos dois colaboradores. |
| `overtime_requests` | `pendente_aprovacao`, `aprovada`, `aprovada_parcial`, `rejeitada` | `pendente_aprovacao → aprovada \| aprovada_parcial \| rejeitada` | Bloqueia fecho do ciclo enquanto houver pendentes. |
| `timesheet_closings` | `aberto`, `em_revisao`, `fechado` | `aberto ↔ em_revisao → fechado` | `fechado` congela snapshot no período. |
| `invoices` | `rascunho`, `emitida`, `paga_parcial`, `paga`, `em_atraso`, `anulada` | `rascunho → emitida`; `emitida → paga_parcial \| paga \| em_atraso \| anulada`; `paga_parcial/em_atraso → paga \| anulada` | Imutável após `emitida`; correção via nota de crédito. |
| `purchase_requests` | `rascunho`, `pendente_aprovacao`, `aprovado`, `rejeitado`, `faturado`, `cancelado` | `rascunho → pendente_aprovacao → aprovado \| rejeitado`; `aprovado → faturado` | `faturado` cria `supplier_bills` + entrada em stock. |
| `maintenance_orders` | `aberta`, `em_curso`, `concluida`, `cancelada` | `aberta → em_curso \| cancelada`; `em_curso → concluida \| cancelada` | `concluida` consolida custo de insumos + prestador. |
| `clinical_notes` | `rascunho`, `assinada`, `validada`, `publicada` | Formal: `rascunho → assinada → validada`; Simplificado: `rascunho → publicada` | Imutável após `assinada`/`publicada`; correções via adenda. |
| `visits` | `pedido`, `aprovado`, `recusado`, `entrou`, `saiu`, `cancelado` | `pedido → aprovado \| recusado \| cancelado`; `aprovado → entrou \| cancelado`; `entrou → saiu` | Sincroniza com `gate_passes` na Portaria. |
| `tickets` | `aberto`, `em_curso`, `aguardando_info`, `aguardando_confirmacao`, `concluido`, `cancelado` | `aberto → em_curso → aguardando_confirmacao → concluido` (ou `em_curso → concluido` interno) | Privacidade por setor; avaria vinculada a `maintenance_orders`. |
