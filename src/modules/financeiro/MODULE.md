# MODULE.md — Contrato Local do Módulo Financeiro & Insumos

> Id `mod_financeiro`. Rota `/financeiro` em `src/routes/financeiro.tsx`, composta por `FinanceiroPage.tsx`.

## 1. Responsabilidade
Contratos, fechos de contabilidade por cliente para faturação externa, recebimentos, stock, compras e fluxo de caixa. O G.E.R.A.S. não é motor fiscal: prepara, fecha e exporta; a fatura é emitida fora. Não edita a ficha clínica, a escala nem a configuração do lar.

A mensalidade do permanente sai da matriz quarto × tipo, com override manual motivado. Centro de dia e fim de semana usam a mensalidade indicada no contrato. Os extras do catálogo lançam-se na conta mesmo sem quarto. Fecho fechado/exportado não se edita: reabrir exige duas autorizações (outra pessoa com a própria palavra-passe), motivo e auditoria; linhas antigas ficam substituídas e extras voltam a pendentes. Pagamento e movimento de stock não se apagam. A compra aprovada, ao registar a fatura do fornecedor, dá entrada no stock, recalcula o custo médio e abre a conta a pagar na mesma transação.

## 2. ADRs que Governam este Módulo
- `ADR-0001` (§2 Isolamento, §3 RBAC, §6 Rigor Financeiro, §7 Stock/Farmácia, §8 Webhooks, §10 Regime de Estadia)

## 3. Tabelas Próprias (Escrita exclusiva deste módulo)
`contract_templates`, `resident_contracts`, `accounting_closings`, `accounting_closing_lines`, `invoices`/`invoice_lines` (histórico), `resident_charges`, `resident_recurring_charges`, `payments`, `suppliers`, `supply_items`, `purchase_requests`, `purchase_request_items`, `supplier_bills`, `stock_movements`, `resident_inventory`, `resident_inventory_movements`.

## 4. Contrato Público (`service.ts`)
- `readTemplates` / `saveTemplate` — modelos de contrato
- `readContracts` / `saveContract` — contratos do utente
- `readBilling` / `saveCharge` / `cancelOpenCharge` / `saveRecurringCharge` / `toggleRecurringCharge` / `previewResidentInvoice` / `closeAccounting` / `reopenAccounting` / `exportAccountingClosings` / `registerPayment` — fecho mensal por cliente (mensalidade + recorrentes + extras), exportação CSV para faturação externa e recebimentos. `createResidentInvoice`/`prepareDraft`/`issueInvoice`/`issueFromContract`/`issueCreditNote`/`notifyInvoice` ficam desativados no serviço; faturas antigas continuam legíveis/recebíveis.
- `readStock` / `saveItem` / `consumeStock` / `adjustStock` / `issueResidentStock` — stock interno e saída para utente
- `receiveResidentGoods` / `changeResidentStock` / `readResidentPharmacyForTenant` — farmácia do utente (família, farmácia do utente, farmácia do lar)
- `recordStockIssueForTenant` — baixa de stock para instalações; devolve o custo em cêntimos, depois da permissão do chamador
- `readMaintenanceCatalog({ facilityId })` / `readMaintenanceOrderProviders({ facilityId })` — artigos, fornecedores e prestador real por ordem, sem permissão `financeiro.*`
- `readPurchases` / `saveSupplier` / `createPurchase` / `submitPurchase` / `approvePurchase` / `rejectPurchase` / `cancelPurchase` / `registerSupplierBill` / `registerDirectBill` / `paySupplierBill` — compras & serviços (incluindo despesas diretas/fixas sem pedido prévio)
- `openPayableForTenant` — conta a pagar para instalações, depois da permissão do chamador
- `readCashflow` — recebimentos, pagamentos e valor de stock

## 5. Dependências de Outros Módulos (somente via `service.ts`)
- `clinica.listResidentsForTenant` / `clinica.readResidentFileForTenant` — utentes e responsável financeiro
- `gestao.readFinanceReference({ facilityId })` — série `invoice_series_prefix`, matriz, extras (com `is_recurring_default`) e pisos, sem permissão `config.*`

## 6. Permissões Atómicas Utilizadas
`financeiro.contract_template.manage`, `financeiro.contract.manage`, `financeiro.charge.manage`, `financeiro.invoice.view`, `financeiro.invoice.issue`, `financeiro.whatsapp.notify`, `financeiro.stock.view`, `financeiro.stock.consume`, `financeiro.stock.manage`, `financeiro.purchase.request`, `financeiro.purchase.approve`, `financeiro.bill.manage`, `financeiro.cashflow.view`. (A edição do catálogo em `Faturação` requer ainda `config.pricing.manage`.)

## 7. Regras de Negócio & Testes de Invariante
- Sem sessão `work`, `/financeiro` vai para `/login`. Sem `financeiro.*`, a rota responde 403. A aba segue a permissão.
- Cada escrita valida uma permissão atómica, filtra `facility_id` da sessão e, com vários efeitos, corre em transação com `writeAudit`.
- Não há SQL às tabelas da clínica, da gestão ou da receção. Não há `readPricing` nem outra leitura `read*(token)` que exija `config.*`.
- Dinheiro e IVA são inteiros (`_cents`, `_bps`). A interface mostra euros e percentagem, sem float.
- Fatura emitida não se apaga. A anulação gera nota de crédito. Pagamentos, movimentos de stock e `resident_recurring_charges` também não se apagam (pausa/reativação via `active`/`ends_on`).
- Rascunho passa a emitida. Emitida passa a parcial, paga, atraso ou anulada. Pedido passa a pendente, depois aprovado ou rejeitado, e aprovado passa a faturado.
- Em **Fechos de contabilidade**, 3 sub-abas (`A fechar`, `Fechos e exportação`, `Extras e recorrentes`): tabela por cliente com mensalidade/recorrentes/extras/total, detalhe por linha, seleção e exportação CSV de fechos fechados. Um fecho por cliente/mês; Caixa reconcilia fechos + faturas antigas − contas a pagar.
- Em **Compras & Serviços**, fornecedores/prestadores aceitam categoria (`insumos`, `clinico`, `higiene`, `limpeza`, `alimentacao`, `servicos`, `manutencao`, `energia`, `agua`, `outros`), faturas de pedidos permitem escolher categoria e `registerDirectBill` lança faturas diretas/fixas sem pedido prévio em `supplier_bills`.
- Datas na interface em português. A interface não mostra nomes de permissões nem identificadores.
- O artigo tem âmbito interno, utente ou misto. A saída `saida_utente` pode abrir um lançamento na conta do utente na mesma transação. Esse lançamento exige `financeiro.charge.manage` antes da transação.
- A farmácia do utente entra por família sem cobrança, por farmácia em nome do utente com reembolso, ou por farmácia em nome do lar com conta a pagar e, se pedido, lançamento na conta. A entrada `farmacia_lar` exige `financeiro.bill.manage`; cobrança diferente de `sem_cobranca` exige `financeiro.charge.manage`, ambas antes da transação. Consumo e acerto não apagam movimentos. Quantidade no mínimo ou abaixo aparece como stock baixo.
- Prova: `tests/invariants/financeiro.test.ts` e `tests/invariants/stock-utentes.test.ts`.
