# UI_STANDARDS.md — Contrato Visual Pinheiro Manso (White-Label)

Contrato obrigatório de interface do **G.E.R.A.S.** baseado na identidade botânica *Pinheiro Manso* (tema claro fixo) com suporte a customização de cores e logotipo por lar.

---

## 1. Paleta, Tokens & White-Label
- **Fonte única:** `src/ui/tokens.css` (defaults em `src/config/theme.config.ts`).
- **Tema fixo claro:** `color-scheme: light`.
- **White-Label dinâmico:** o `AppShell` aplica `--color-pine`, `--color-pine-deep`, `--color-pine-subtle` e `--color-paper` a partir do registo do lar em `facilities` (e renderiza o logotipo configurado ou `PineLogo` por omissão).
- **Regra anti-fuga:** PROIBIDO usar classes de cor Tailwind cruas (`bg-red-800`, `text-emerald-500`, `bg-amber-500`) nos componentes de domínio. Usar exclusivamente os tokens semânticos (`bg-pine`, `bg-clay`, `hover:bg-clay-deep`, `bg-success-subtle`, `text-success`, `bg-warn-subtle`, `text-warn`, `bg-danger-subtle`, `text-danger`, `bg-sand-muted`).
- **Tokens semânticos de turnos (Calendário Pessoal):** `shift-morning-{bg,fg,bd}` (Manhã/Dia/Geral), `shift-afternoon-{bg,fg,bd}` (Tarde), `shift-night-{bg,fg,bd}` (Noite), `shift-off-{bg,fg,bd}` (Folga `DSR`/`DSC`), `shift-vacation-{bg,fg,bd}` (Férias), `shift-justified-{bg,fg,bd}` (Falta justificada / Baixa / Licença) e `shift-absence-{bg,fg,bd}` (Falta injustificada).

---

## 2. Tipografia & Iconografia
- **Fonte:** `IBM Plex Sans` carregada com pesos **`400;500;600;700`** (corrige a ausência do peso `700` do protótipo).
- **Números & Finanças:** TODO valor monetário, hora, contador, KPI e percentagem usa obrigatoriamente `tabular-nums`. Colunas monetárias são alinhadas à direita (`text-right`).
- **Ícones:** `lucide-react` exclusivamente:
  - Navegação / botões / abas: `size-4` (16px)
  - Cabeçalho de página / fechar modal: `size-5` (20px)
  - Metadados compactos: `size-3.5` (14px)
  - Alvos de toque do PDA: `size-8` (32px)

---

## 3. Alturas, Raios e Escada de Z-Index (Rigidez de Grid 4px)
| Elemento | Tamanho `sm` | Tamanho `md` (Padrão) | Tamanho `lg` |
| :--- | :--- | :--- | :--- |
| Botões (`<Btn>`) | `h-8` (32px) | `h-10` (40px) | `h-12` (48px) |
| Inputs / Selects / Filtros | `h-8` (32px) | `h-10` (40px) | `h-12` (48px) |

- **Exceção de Toque (PDA / Quiosque de Ponto):** alvos dedicados `min-h-16` (teclado PIN) e `min-h-28` (voz/câmara), restritos a `src/modules/pda/`.
- **Raios oficiais:**
  - Controlos (botões, inputs, selects, itens de menu): `rounded-lg` (8px)
  - Cards, painéis, notices, tabelas: `rounded-xl` (12px)
  - Modais, drawers, shells de login: `rounded-2xl` (16px)
- **Z-Index:** `0` conteúdo · `10` thead sticky · `20` header/topbar sticky (`h-14` / 56px) · `30` dropdowns/popovers · `40` backdrop/scrim (`bg-ink/60`) · `50` modais/drawers (`<Sheet>`) · `60` toasts/notificações.

---

## 4. Layout (App Shell & Larguras)
- **Sidebar desktop:** fixa `w-64` (`256px`), `bg-pine text-sand`, drawer deslizante abaixo de `md:`.
- **Container de conteúdo:** `max-w-7xl mx-auto px-4 py-6 md:px-8`. Exceção: grelhas horizontais densas (ex.: grelha mensal da Escala) podem usar `max-w-full`.
- **Área Pessoal (`/pessoal`):** centrada em `max-w-6xl` (calendário e detalhe do dia lado a lado em desktop).
- **Login:** grelha `lg:grid-cols-[1.1fr_0.9fr]` com painel de marca `bg-pine` + formulário `max-w-md`.

---

## 5. Componentes Canónicos (`src/ui/`)

### `<DataTable>` (Único padrão de tabelas)
- Cabeçalho `thead` fixo (`h-10`, `text-xs font-semibold uppercase tracking-wider text-mist bg-sand border-b border-line`).
- **2 densidades oficiais:**
  - `standard` (padrão — Utentes, Colaboradores, Financeiro, Manutenção): linhas `h-12` (`py-3 px-3`).
  - `compact` (Portaria, Escala, Extratos densos): linhas `h-9` (`py-1.5 px-2`).
- Hover unificado: `hover:bg-sand-muted` (`#f8faf8`). Sem zebra.
- Rodapé de totais financeiros sobre `bg-sand-muted font-semibold tabular-nums`.
- Menus de ação de linha renderizam em portal (`z-30`) para nunca sofrerem corte por `overflow-x-auto`.

### `<StatusBadge>` (Mapa Semântico Unificado)
Todos os estados usam `<StatusBadge>` (acabam estados só em texto solto em Medicação/Visitas):
- **Sucesso (`success`):** `aprovado`, `paga`, `concluida`, `administrado`, `operacional`, `fechado`, `ativo`, `normal`
- **Aviso (`warn`):** `pedido`, `pendente`, `pendente_aprovacao`, `aberta`, `em_revisao`, `stock_baixo`, `paga_parcial`, `sos`
- **Perigo (`danger`):** `em_atraso`, `critico`, `recusado`, `rejeitada`, `esgotado`, `avariado`, `falta_injustificada`
- **Marca (`brand`):** `emitida`, `em_curso`, `entrou`, `assinada`, `validada`, `confirmada`
- **Neutro (`neutral`):** `rascunho`, `saiu`, `cancelado`, `anulada`, `inativo`, `arquivado`

### `<Sheet>` e `<Notice>`
- Todos os diálogos e drawers laterais usam `<Sheet>` (proibido criar modais ad-hoc por ecrã).
- Todos os avisos/alertas de feedback usam `<Notice>` ou o Toast global (proibido misturar banners inline com estilos divergentes).
