# MODULE.md — Contrato Local do Módulo Financeiro & Insumos

> Id `mod_financeiro`. Rota prevista `/financeiro`. Nesta fase não há rota registada nem função exportada.

## 1. Responsabilidade
Contratos, faturação, pagamentos, stock e compras. Não edita a ficha clínica nem a escala.

## 2. ADRs que Governam este Módulo
- `ADR-0002`
- `ADR-0003`
- `ADR-0005`
- `ADR-0006`

## 3. Tabelas Próprias (Escrita exclusiva deste módulo)
- `contract_templates`
- `resident_contracts`
- `invoices`
- `invoice_lines`
- `resident_charges`
- `payments`
- `suppliers`
- `supply_items`
- `purchase_requests`
- `purchase_request_items`
- `supplier_bills`
- `stock_movements`

## 4. Contrato Público (`service.ts`)
Nenhuma função exportada nesta fase.

## 5. Dependências de Outros Módulos (somente via `service.ts`)
- `mod_clinica` — consulta utentes e responsável financeiro (só via `service.ts`, ainda sem função)
- `mod_gestao` — lê matriz de mensalidades e integrações cifradas (só via `service.ts`, ainda sem função)
- `mod_rececao` — disparo manual de aviso de fatura/atraso no WhatsApp (só via `service.ts`, ainda sem função)

## 6. Permissões Atómicas Utilizadas
- `financeiro.contract_template.manage`
- `financeiro.contract.manage`
- `financeiro.charge.manage`
- `financeiro.invoice.view`
- `financeiro.invoice.issue`
- `financeiro.whatsapp.notify`
- `financeiro.stock.view`
- `financeiro.stock.consume`
- `financeiro.stock.manage`
- `financeiro.purchase.request`
- `financeiro.purchase.approve`
- `financeiro.bill.manage`
- `financeiro.cashflow.view`

## 7. Regras de Negócio & Testes de Invariante
- Nenhuma regra de domínio nesta fase.
- As travas da fundação ficam em `tests/invariants/`, sem importar este `service.ts`.
