# MODULE.md — Contrato Local do Módulo `<nome>`

> Copie este modelo para `src/modules/<dominio>/MODULE.md` ao criar cada módulo. Mantenha abaixo de 100 linhas.

## 1. Responsabilidade
Descreva em 2–3 frases o que este domínio resolve e o que explicitamente **não** lhe pertence.

## 2. ADRs que Governam este Módulo
- `ADR-0001` (fronteiras)
- `ADR-0002` (`facility_id`)
- `ADR-0003` (permissões atómicas)
- *(adicionar ADRs específicos do domínio)*

## 3. Tabelas Próprias (Escrita exclusiva deste módulo)
- `tabela_a`
- `tabela_b`

## 4. Contrato Público (`service.ts`)
Funções que outros módulos podem importar:
- `funcaoPublicaA(ctx, input)` — descrição curta

## 5. Dependências de Outros Módulos (somente via `service.ts`)
- `outro_modulo.service.funcaoX` — motivo

## 6. Permissões Atómicas Utilizadas
- `dominio.recurso.view`
- `dominio.recurso.write`

## 7. Regras de Negócio & Testes de Invariante
- Regra crítica 1 → `tests/invariants/adr-00XX-*.test.ts`
- Regra crítica 2 → `tests/invariants/adr-00XX-*.test.ts`
