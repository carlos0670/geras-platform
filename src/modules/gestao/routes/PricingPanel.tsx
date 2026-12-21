import { useEffect, useState, type ReactNode } from 'react'
import { useServerFn } from '@tanstack/react-start'
import { Btn } from '../../../ui/Btn.tsx'
import { DataTable, type DataTableColumn } from '../../../ui/DataTable.tsx'
import { Field } from '../../../ui/Field.tsx'
import { Notice } from '../../../ui/Notice.tsx'
import { Sheet } from '../../../ui/Sheet.tsx'
import { StatusBadge } from '../../../ui/StatusBadge.tsx'
import type { ExtraService, Pricing, ResidentType, RoomType } from '../schemas.ts'
import { eurosToCents, formatEuros, formatPercent, percentToBps } from './display-units.ts'
import { loadPricingFn, saveExtraFn, savePriceFn, saveResidentTypeFn } from './pricing-fns.ts'

type NoticeState = { tone: 'danger' | 'success' | 'warn'; text: string }

type Editor =
  | { kind: 'residentType'; id: string | null; name: string; description: string; active: 'sim' | 'nao' }
  | {
      kind: 'price'
      id: string | null
      roomTypeId: string
      residentTypeId: string
      monthlyEuros: string
      taxPercent: string
      exemptionReason: string
    }
  | {
      kind: 'extra'
      id: string | null
      name: string
      defaultEuros: string
      taxPercent: string
      exemptionReason: string
      isRecurringDefault: boolean
      active: 'sim' | 'nao'
    }

function moneyOrKeep(value: string): string {
  const cents = eurosToCents(value)
  return cents === null ? value : formatEuros(cents)
}

function percentOrKeep(value: string): string {
  const bps = percentToBps(value)
  return bps === null ? value : formatPercent(bps)
}

function Choice({
  label,
  name,
  value,
  onChange,
  children,
}: {
  label: string
  name: string
  value: string
  onChange: (value: string) => void
  children: ReactNode
}) {
  return (
    <label className="block text-sm text-ink">
      <span className="mb-1.5 block font-medium">{label}</span>
      <select
        name={name}
        value={value}
        className="h-10 w-full rounded-lg border border-line bg-sand px-3 text-ink"
        onChange={(event) => onChange(event.target.value)}
      >
        {children}
      </select>
    </label>
  )
}

function ActiveBadge({ active }: { active: boolean }) {
  return <StatusBadge tone={active ? 'success' : 'neutral'}>{active ? 'Ativo' : 'Inativo'}</StatusBadge>
}

export function PricingPanel() {
  const load = useServerFn(loadPricingFn)
  const saveResidentType = useServerFn(saveResidentTypeFn)
  const savePrice = useServerFn(savePriceFn)
  const saveExtra = useServerFn(saveExtraFn)
  const [pricing, setPricing] = useState<Pricing | null>(null)
  const [notice, setNotice] = useState<NoticeState | null>(null)
  const [pending, setPending] = useState(false)
  const [editor, setEditor] = useState<Editor | null>(null)

  function open(next: Editor) {
    setNotice(null)
    setEditor(next)
  }

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const result = await load()
      if (cancelled) return
      if (!result.ok) {
        setNotice({ tone: 'danger', text: result.message })
        return
      }
      setPricing(result.pricing)
    })()
    return () => {
      cancelled = true
    }
  }, [load])

  function run(task: () => Promise<{ ok: true; pricing: Pricing } | { ok: false; message: string } | null>, saved: string) {
    setPending(true)
    setNotice(null)
    void (async () => {
      try {
        const result = await task()
        if (!result) return
        if (!result.ok) {
          setNotice({ tone: 'danger', text: result.message })
          return
        }
        setPricing(result.pricing)
        setEditor(null)
        setNotice({ tone: 'success', text: saved })
      } catch {
        setNotice({ tone: 'danger', text: 'dados inválidos' })
      } finally {
        setPending(false)
      }
    })()
  }

  if (!pricing) {
    return notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : <p className="mt-6 text-mist">A carregar o preçário.</p>
  }

  const matrixReady = pricing.roomTypes.length > 0 && pricing.residentTypes.length > 0
  const priceColumns: Array<DataTableColumn<RoomType>> = [
    { key: 'room', header: 'Tipo de quarto', cell: (row) => row.name },
    ...pricing.residentTypes.map((resident) => ({
      key: resident.id,
      header: resident.active ? resident.name : `${resident.name} (inativo)`,
      align: 'right' as const,
      numeric: true,
      cell: (row: RoomType) => {
        const price = pricing.prices.find((item) => item.roomTypeId === row.id && item.residentTypeId === resident.id)
        return (
          <div className="flex flex-col items-end gap-2">
            <span className="tabular-nums">{price ? formatEuros(price.monthlyCents) : '—'}</span>
            {price ? <span className="text-xs text-mist tabular-nums">IVA {formatPercent(price.taxRateBps)}</span> : null}
            <Btn
              type="button"
              size="sm"
              tone="neutral"
              disabled={pending}
              aria-label={`${price ? 'Editar' : 'Definir'} mensalidade ${row.name} ${resident.name}`}
              onClick={() =>
                open({
                  kind: 'price',
                  id: price?.id ?? null,
                  roomTypeId: row.id,
                  residentTypeId: resident.id,
                  monthlyEuros: price ? formatEuros(price.monthlyCents) : '',
                  taxPercent: price ? formatPercent(price.taxRateBps) : '0%',
                  exemptionReason: price?.exemptionReason ?? '',
                })
              }
            >
              {price ? 'Editar' : 'Definir'}
            </Btn>
          </div>
        )
      },
    })),
  ]

  const sheetTitle =
    editor?.kind === 'residentType'
      ? editor.id
        ? 'Editar tipo de utente'
        : 'Novo tipo de utente'
      : editor?.kind === 'price'
        ? editor.id
          ? 'Editar mensalidade'
          : 'Nova mensalidade'
        : editor?.kind === 'extra'
          ? editor.id
            ? 'Editar extra'
            : 'Novo extra'
          : 'Preçário'

  return (
    <div className="mt-6 flex flex-col gap-8">
      {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}
      <p className="text-sm text-mist">Mensalidades e extras mostram-se em euros, com o IVA em percentagem. A matriz cruza o tipo de quarto com o tipo de utente.</p>

      <section className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-lg">Tipos de utente</h3>
          <Btn type="button" disabled={pending} onClick={() => open({ kind: 'residentType', id: null, name: '', description: '', active: 'sim' })}>
            Novo tipo
          </Btn>
        </div>
        <DataTable
          rows={pricing.residentTypes}
          loading={pricing === null}
          columns={[
            { key: 'name', header: 'Nome', cell: (row: ResidentType) => row.name },
            { key: 'description', header: 'Descrição', cell: (row: ResidentType) => row.description ?? '—' },
            { key: 'active', header: 'Estado', cell: (row: ResidentType) => <ActiveBadge active={row.active} /> },
            {
              key: 'actions',
              header: 'Ações',
              cell: (row: ResidentType) => (
                <Btn
                  type="button"
                  size="sm"
                  tone="neutral"
                  disabled={pending}
                  aria-label={`Editar ${row.name}`}
                  onClick={() =>
                    open({
                      kind: 'residentType',
                      id: row.id,
                      name: row.name,
                      description: row.description ?? '',
                      active: row.active ? 'sim' : 'nao',
                    })
                  }
                >
                  Editar
                </Btn>
              ),
            },
          ]}
        />
      </section>

      <section className="flex flex-col gap-4">
        <h3 className="text-lg">Matriz de mensalidades</h3>
        {pricing.roomTypes.length === 0 ? (
          <Notice tone="warn">Crie um tipo de quarto em Espaços e Alojamento para preencher a matriz.</Notice>
        ) : null}
        {pricing.residentTypes.length === 0 ? <Notice tone="warn">Crie um tipo de utente para preencher a matriz.</Notice> : null}
        {matrixReady ? <DataTable rows={pricing.roomTypes} columns={priceColumns} loading={pricing === null} /> : null}
      </section>

      <section className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-lg">Catálogo de extras</h3>
          <Btn
            type="button"
            disabled={pending}
            onClick={() => open({ kind: 'extra', id: null, name: '', defaultEuros: '', taxPercent: '0%', exemptionReason: '', isRecurringDefault: false, active: 'sim' })}
          >
            Novo extra
          </Btn>
        </div>
        <DataTable
          rows={pricing.extras}
          loading={pricing === null}
          columns={[
            { key: 'name', header: 'Nome', cell: (row: ExtraService) => row.name },
            {
              key: 'euros',
              header: 'Valor',
              align: 'right',
              numeric: true,
              cell: (row: ExtraService) => formatEuros(row.defaultCents),
            },
            {
              key: 'tax',
              header: 'IVA',
              align: 'right',
              numeric: true,
              cell: (row: ExtraService) => formatPercent(row.taxRateBps),
            },
            { key: 'exemption', header: 'Isenção', cell: (row: ExtraService) => row.exemptionReason ?? '—' },
            {
              key: 'recurring',
              header: 'Tipo',
              cell: (row: ExtraService) =>
                row.isRecurringDefault ? (
                  <StatusBadge tone="brand">Recorrente</StatusBadge>
                ) : (
                  <StatusBadge tone="neutral">Avulso</StatusBadge>
                ),
            },
            { key: 'active', header: 'Estado', cell: (row: ExtraService) => <ActiveBadge active={row.active} /> },
            {
              key: 'actions',
              header: 'Ações',
              cell: (row: ExtraService) => (
                <Btn
                  type="button"
                  size="sm"
                  tone="neutral"
                  disabled={pending}
                  aria-label={`Editar extra ${row.name}`}
                  onClick={() =>
                    open({
                      kind: 'extra',
                      id: row.id,
                      name: row.name,
                      defaultEuros: formatEuros(row.defaultCents),
                      taxPercent: formatPercent(row.taxRateBps),
                      exemptionReason: row.exemptionReason ?? '',
                      isRecurringDefault: row.isRecurringDefault,
                      active: row.active ? 'sim' : 'nao',
                    })
                  }
                >
                  Editar
                </Btn>
              ),
            },
          ]}
        />
      </section>

      <Sheet open={editor !== null} side="right" title={sheetTitle} onClose={() => setEditor(null)}>
        {notice && editor ? (
          <div className="px-4 pb-4">
            <Notice tone={notice.tone}>{notice.text}</Notice>
          </div>
        ) : null}
        {editor?.kind === 'residentType' ? (
          <form
            className="flex flex-col gap-4 px-4 pb-6"
            onSubmit={(event) => {
              event.preventDefault()
              const current = editor
              run(
                () =>
                  saveResidentType({
                    data: {
                      id: current.id,
                      name: current.name,
                      description: current.description,
                      active: current.active === 'sim',
                    },
                  }),
                'Tipo de utente guardado.',
              )
            }}
          >
            <Field label="Nome" name="residentTypeName" value={editor.name} onChange={(event) => open({ ...editor, name: event.target.value })} />
            <Field
              label="Descrição"
              name="residentTypeDescription"
              value={editor.description}
              onChange={(event) => open({ ...editor, description: event.target.value })}
            />
            <Choice label="Estado" name="residentTypeActive" value={editor.active} onChange={(value) => open({ ...editor, active: value === 'nao' ? 'nao' : 'sim' })}>
              <option value="sim">Ativo</option>
              <option value="nao">Inativo</option>
            </Choice>
            <Btn type="submit" disabled={pending}>
              Guardar tipo de utente
            </Btn>
          </form>
        ) : null}
        {editor?.kind === 'price' ? (
          <form
            className="flex flex-col gap-4 px-4 pb-6"
            onSubmit={(event) => {
              event.preventDefault()
              const current = editor
              // ADR-0005: euros e percentagem viram inteiros exatos aqui, antes da Server Function.
              const monthlyCents = eurosToCents(current.monthlyEuros)
              const taxRateBps = percentToBps(current.taxPercent)
              if (monthlyCents === null || taxRateBps === null) {
                setNotice({ tone: 'danger', text: 'dados inválidos' })
                return
              }
              run(
                () =>
                  savePrice({
                    data: {
                      id: current.id,
                      roomTypeId: current.roomTypeId,
                      residentTypeId: current.residentTypeId,
                      monthlyCents,
                      taxRateBps,
                      exemptionReason: current.exemptionReason,
                    },
                  }),
                'Mensalidade guardada.',
              )
            }}
          >
            <Choice label="Tipo de quarto" name="roomTypeId" value={editor.roomTypeId} onChange={(roomTypeId) => open({ ...editor, roomTypeId })}>
              {pricing.roomTypes.map((type) => (
                <option key={type.id} value={type.id}>
                  {type.name}
                </option>
              ))}
            </Choice>
            <Choice
              label="Tipo de utente"
              name="residentTypeId"
              value={editor.residentTypeId}
              onChange={(residentTypeId) => open({ ...editor, residentTypeId })}
            >
              {pricing.residentTypes.map((type) => (
                <option key={type.id} value={type.id}>
                  {type.name}
                </option>
              ))}
            </Choice>
            <Field
              label="Mensalidade"
              name="monthlyEuros"
              inputMode="decimal"
              className="tabular-nums text-right"
              placeholder="1 850,00 €"
              value={editor.monthlyEuros}
              hint="Exemplo: 1 850,00 €."
              onChange={(event) => open({ ...editor, monthlyEuros: event.target.value })}
              onBlur={(event) => open({ ...editor, monthlyEuros: moneyOrKeep(event.currentTarget.value) })}
            />
            <Field
              label="IVA"
              name="taxPercent"
              inputMode="decimal"
              className="tabular-nums text-right"
              placeholder="23%"
              value={editor.taxPercent}
              hint="Exemplo: 23%. Zero admite isenção."
              onChange={(event) => open({ ...editor, taxPercent: event.target.value })}
              onBlur={(event) => open({ ...editor, taxPercent: percentOrKeep(event.currentTarget.value) })}
            />
            <Field
              label="Motivo de isenção"
              name="exemptionReason"
              value={editor.exemptionReason}
              onChange={(event) => open({ ...editor, exemptionReason: event.target.value })}
            />
            <Btn type="submit" disabled={pending}>
              Guardar mensalidade
            </Btn>
          </form>
        ) : null}
        {editor?.kind === 'extra' ? (
          <form
            className="flex flex-col gap-4 px-4 pb-6"
            onSubmit={(event) => {
              event.preventDefault()
              const current = editor
              // ADR-0005: euros e percentagem viram inteiros exatos aqui, antes da Server Function.
              const defaultCents = eurosToCents(current.defaultEuros)
              const taxRateBps = percentToBps(current.taxPercent)
              if (defaultCents === null || taxRateBps === null) {
                setNotice({ tone: 'danger', text: 'dados inválidos' })
                return
              }
              run(
                () =>
                  saveExtra({
                    data: {
                      id: current.id,
                      name: current.name,
                      defaultCents,
                      taxRateBps,
                      exemptionReason: current.exemptionReason,
                      isRecurringDefault: current.isRecurringDefault,
                      active: current.active === 'sim',
                    },
                  }),
                'Extra guardado.',
              )
            }}
          >
            <Field label="Nome" name="extraName" value={editor.name} onChange={(event) => open({ ...editor, name: event.target.value })} />
            <Field
              label="Valor"
              name="defaultEuros"
              inputMode="decimal"
              className="tabular-nums text-right"
              placeholder="1 850,00 €"
              value={editor.defaultEuros}
              hint="Exemplo: 1 850,00 €."
              onChange={(event) => open({ ...editor, defaultEuros: event.target.value })}
              onBlur={(event) => open({ ...editor, defaultEuros: moneyOrKeep(event.currentTarget.value) })}
            />
            <Field
              label="IVA"
              name="extraTaxPercent"
              inputMode="decimal"
              className="tabular-nums text-right"
              placeholder="23%"
              value={editor.taxPercent}
              hint="Exemplo: 23%. Zero admite isenção."
              onChange={(event) => open({ ...editor, taxPercent: event.target.value })}
              onBlur={(event) => open({ ...editor, taxPercent: percentOrKeep(event.currentTarget.value) })}
            />
            <Field
              label="Motivo de isenção"
              name="extraExemption"
              value={editor.exemptionReason}
              onChange={(event) => open({ ...editor, exemptionReason: event.target.value })}
            />
            <label className="flex items-center gap-2 text-sm text-ink">
              <input
                type="checkbox"
                checked={editor.isRecurringDefault}
                onChange={(event) => open({ ...editor, isRecurringDefault: event.target.checked })}
              />
              Recorrente por omissão (sugestão mensal)
            </label>
            <Choice label="Estado" name="extraActive" value={editor.active} onChange={(value) => open({ ...editor, active: value === 'nao' ? 'nao' : 'sim' })}>
              <option value="sim">Ativo</option>
              <option value="nao">Inativo</option>
            </Choice>
            <Btn type="submit" disabled={pending}>
              Guardar extra
            </Btn>
          </form>
        ) : null}
      </Sheet>
    </div>
  )
}
