# ADR-0005: Rigor financeiro em cêntimos, imutabilidade, modelos de contrato e adapters
- **Data:** 2026-12-05
- **Estado:** Aceite
- **Módulos afetados:** financeiro, gestao, estrutura

## Contexto
O novo módulo Financeiro integra contratos de utentes (baseados em `Tipo de Quarto × Tipo de Utente`), extras, compras de insumos em 2 etapas, stock geral e custos de manutenção, com necessidade futura de ligação a gateways de pagamento e faturação fiscal certificada (AT/SAF-T).

## Decisão
1. **Precisão:** todos os valores monetários em `BIGINT` (cêntimos, sufixo `_cents`) e taxas de IVA em basis points (`INTEGER`, ex. `2300` = 23%).
2. **Imutabilidade:** faturas emitidas (`invoices`), pagamentos (`payments`) e movimentos de stock (`stock_movements`) nunca sofrem `DELETE` nem edição destrutiva; correções fazem-se via nota de crédito/estorno ou movimento compensatório auditado.
3. **Modelos de Contrato:** `contract_templates` define regras reutilizáveis (mensalidade antecipada/vencida, extras no mês seguinte/separados, cálculo pró-rata/quinzenal/mês inteiro), permitindo override manual por contrato.
4. **Compras em 2 etapas:** `purchase_requests` (pedido + aprovação da Direção) → `supplier_bills` (fatura anexada que, em transação única, dá entrada no stock, atualiza custo médio e gera conta a pagar).
5. **Adapters & Segredos:** `FiscalAdapter` (Fase 1 interno) e `PaymentGatewayAdapter` desacoplados; credenciais em `facility_integrations` cifradas com AES-256-GCM.

## Alternativas Rejeitadas (NÃO FAZER)
- ❌ Não usar `FLOAT`/`DOUBLE` para dinheiro nem editar saldo de stock diretamente sem `stock_movements`.
- ❌ Não executar `DELETE` em faturas emitidas ou pagamentos.
- ❌ Não acoplar SDKs de gateway/faturação fiscal diretamente nos casos de uso do domínio.
- ❌ Não devolver chaves de API em claro nas respostas de leitura da configuração.

## Prova no Código (Travas)
- Interfaces: `src/modules/financeiro/adapters/fiscal.ts`, `src/modules/financeiro/adapters/payment-gateway.ts`
- Cifragem: `src/core/crypto/secrets.ts`
- Teste de regressão: `tests/invariants/adr-0005-financial-immutability.test.ts`
