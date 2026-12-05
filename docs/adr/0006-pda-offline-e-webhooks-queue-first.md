# ADR-0006: Quiosque PDA sem colisão de PIN, fila offline e webhooks *queue-first*
- **Data:** 2026-12-05
- **Estado:** Aceite (corrige colisão de PIN, bloqueio do aparelho e perda no webhook do protótipo `0.5.0`)
- **Módulos afetados:** pda, rececao, financeiro

## Contexto
No protótipo legado, o quiosque PDA testava um PIN de 4 dígitos contra todos os cuidadores ativos (risco de atribuição errada), bloqueava o telemóvel inteiro após 5 falhas, perdia registos sem Wi-Fi e o webhook WhatsApp respondia HTTP `200` mesmo quando lançava exceção.

## Decisão
1. **PDA Quiosque:** seleção obrigatória do cuidador (nome/crachá) ANTES da introdução do PIN; bloqueio de 15 min aplicado ao colaborador (`staff_pin_lock`), nunca ao dispositivo; expiração fixa de 5 min.
2. **Offline Idempotente:** registos no PDA são gravados em `IndexedDB` com `client_event_uuid` e sincronizados automaticamente; o servidor ignora duplicados via `UNIQUE (facility_id, client_event_uuid)`.
3. **Webhooks *Queue-First*:** webhooks externos (Meta WhatsApp e Gateways de Pagamento) validam a assinatura criptográfica e persistem o payload bruto em `webhook_inbound_queue` (deduplicado por ID externo) ANTES de responder HTTP `200`. Se o insert falhar, devolvem `500` para o provedor reenviar.

## Alternativas Rejeitadas (NÃO FAZER)
- ❌ Não autenticar PIN de 4 dígitos percorrendo todos os colaboradores sem identificação prévia.
- ❌ Não bloquear um aparelho partilhado por falhas de PIN de um único utilizador.
- ❌ Não engolir exceções com `return Response(200)` dentro de handlers de webhook.

## Prova no Código (Travas)
- Quiosque: `src/modules/pda/service.ts`
- Webhooks: `src/modules/rececao/whatsapp-webhook.ts`, `src/modules/financeiro/payment-webhook.ts`
- Teste de regressão: `tests/invariants/adr-0006-pda-and-webhooks.test.ts`
