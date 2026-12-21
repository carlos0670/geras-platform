import { useEffect, useState } from 'react'
import { useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { Btn } from '../../../ui/Btn.tsx'
import { DataTable } from '../../../ui/DataTable.tsx'
import { Field } from '../../../ui/Field.tsx'
import { Notice } from '../../../ui/Notice.tsx'
import { PineLogo } from '../../../ui/PineLogo.tsx'
import { Sheet } from '../../../ui/Sheet.tsx'
import { StatusBadge } from '../../../ui/StatusBadge.tsx'
import type { FacilityColors, FacilityHoliday, FacilityIdentity, HolidayScope, LogoUpload } from '../schemas.ts'
import { addFacilityHolidayFn, loadFacilityIdentityFn, removeFacilityHolidayFn, saveFacilityIdentityFn } from './facility-fns.ts'

const SCOPE_LABEL: Record<HolidayScope, string> = {
  nacional: 'Nacional',
  municipal: 'Municipal',
  lar: 'Do lar',
}

const SCOPE_TONE: Record<HolidayScope, 'brand' | 'warn' | 'neutral'> = {
  nacional: 'brand',
  municipal: 'warn',
  lar: 'neutral',
}

type Draft = {
  name: string
  legalName: string
  taxId: string
  address: string
  postalCode: string
  city: string
  municipality: string
  phone: string
  email: string
  invoiceSeriesPrefix: string
  launchOn: string
  visitHoursStart: string
  visitHoursEnd: string
  colors: FacilityColors
}

type NoticeState = { tone: 'danger' | 'success'; text: string }

function draftFrom(identity: FacilityIdentity): Draft {
  return {
    name: identity.name,
    legalName: identity.legalName ?? '',
    taxId: identity.taxId ?? '',
    address: identity.address ?? '',
    postalCode: identity.postalCode ?? '',
    city: identity.city ?? '',
    municipality: identity.municipality ?? '',
    phone: identity.phone ?? '',
    email: identity.email ?? '',
    invoiceSeriesPrefix: identity.invoiceSeriesPrefix,
    launchOn: identity.launchOn ?? '',
    visitHoursStart: identity.visitHoursStart,
    visitHoursEnd: identity.visitHoursEnd,
    colors: identity.colors,
  }
}

function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(new Error('ficheiro ilegível'))
    reader.readAsDataURL(file)
  })
}

export function FacilityIdentityPanel() {
  const router = useRouter()
  const load = useServerFn(loadFacilityIdentityFn)
  const save = useServerFn(saveFacilityIdentityFn)
  const addHoliday = useServerFn(addFacilityHolidayFn)
  const removeHoliday = useServerFn(removeFacilityHolidayFn)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [holidays, setHolidays] = useState<FacilityHoliday[]>([])
  const [logoChoice, setLogoChoice] = useState<'keep' | 'clear' | LogoUpload>('keep')
  const [preview, setPreview] = useState<string | null>(null)
  const [fileKey, setFileKey] = useState(0)
  const [notice, setNotice] = useState<NoticeState | null>(null)
  const [pending, setPending] = useState(false)
  const [readingLogo, setReadingLogo] = useState(false)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [holidayDate, setHolidayDate] = useState('')
  const [holidayName, setHolidayName] = useState('')
  const [holidayScope, setHolidayScope] = useState<HolidayScope>('nacional')

  function apply(identity: FacilityIdentity) {
    setDraft(draftFrom(identity))
    setHolidays(identity.holidays)
    setLogoChoice('keep')
    setPreview(identity.logo?.url ?? null)
    setFileKey((value) => value + 1)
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
      apply(result.identity)
    })()
    return () => {
      cancelled = true
    }
  }, [load])

  if (!draft) {
    return notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : <p className="text-mist">A carregar a ficha.</p>
  }

  const colors = draft.colors

  return (
    <div className="mt-6 flex flex-col gap-8">
      {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}
      <form
        className="flex flex-col gap-8"
        onSubmit={(event) => {
          event.preventDefault()
          setPending(true)
          setNotice(null)
          void (async () => {
            try {
              const result = await save({
                data: {
                  ...draft,
                  logo: logoChoice === 'keep' ? undefined : logoChoice === 'clear' ? null : logoChoice,
                },
              })
              if (!result.ok) {
                setNotice({ tone: 'danger', text: result.message })
                return
              }
              apply(result.identity)
              setNotice({ tone: 'success', text: 'Ficha guardada.' })
              await router.invalidate()
            } catch {
              setNotice({ tone: 'danger', text: 'dados inválidos' })
            } finally {
              setPending(false)
            }
          })()
        }}
      >
        <section className="flex flex-col gap-4">
          <h3 className="text-lg">Dados do lar</h3>
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Nome" name="name" value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
            <Field
              label="Denominação legal"
              name="legalName"
              value={draft.legalName}
              onChange={(event) => setDraft({ ...draft, legalName: event.target.value })}
            />
            <Field label="NIF" name="taxId" value={draft.taxId} onChange={(event) => setDraft({ ...draft, taxId: event.target.value })} />
            <Field
              label="Série de faturação"
              name="invoiceSeriesPrefix"
              value={draft.invoiceSeriesPrefix}
              maxLength={10}
              className="tabular-nums"
              placeholder="FT"
              hint="Padrão FT. De 1 a 10 letras ou algarismos."
              onChange={(event) => setDraft({ ...draft, invoiceSeriesPrefix: event.target.value.toUpperCase() })}
            />
            <Field label="Telefone" name="phone" value={draft.phone} onChange={(event) => setDraft({ ...draft, phone: event.target.value })} />
            <Field label="E-mail" name="email" type="email" value={draft.email} onChange={(event) => setDraft({ ...draft, email: event.target.value })} />
            <Field
              label="Data de arranque"
              name="launchOn"
              type="date"
              value={draft.launchOn}
              onChange={(event) => setDraft({ ...draft, launchOn: event.target.value })}
            />
            <div className="md:col-span-2">
              <Field label="Morada" name="address" value={draft.address} onChange={(event) => setDraft({ ...draft, address: event.target.value })} />
            </div>
            <Field
              label="Código postal"
              name="postalCode"
              value={draft.postalCode}
              onChange={(event) => setDraft({ ...draft, postalCode: event.target.value })}
            />
            <Field label="Localidade" name="city" value={draft.city} onChange={(event) => setDraft({ ...draft, city: event.target.value })} />
            <Field
              label="Concelho"
              name="municipality"
              hint="Concelho do feriado municipal."
              value={draft.municipality}
              onChange={(event) => setDraft({ ...draft, municipality: event.target.value })}
            />
            <Field
              label="Visitas desde"
              name="visitHoursStart"
              type="time"
              value={draft.visitHoursStart}
              onChange={(event) => setDraft({ ...draft, visitHoursStart: event.target.value })}
            />
            <Field
              label="Visitas até"
              name="visitHoursEnd"
              type="time"
              value={draft.visitHoursEnd}
              onChange={(event) => setDraft({ ...draft, visitHoursEnd: event.target.value })}
            />
          </div>
        </section>

        <section className="flex flex-col gap-4">
          <h3 className="text-lg">Identidade visual</h3>
          <div className="grid gap-4 md:grid-cols-4">
            <Field
              label="Cor principal"
              name="brandPrimary"
              type="color"
              value={colors.primary}
              hint={<span className="tabular-nums">{colors.primary}</span>}
              onChange={(event) => setDraft({ ...draft, colors: { ...colors, primary: event.target.value } })}
            />
            <Field
              label="Cor principal escura"
              name="brandPrimaryDeep"
              type="color"
              value={colors.primaryDeep}
              hint={<span className="tabular-nums">{colors.primaryDeep}</span>}
              onChange={(event) => setDraft({ ...draft, colors: { ...colors, primaryDeep: event.target.value } })}
            />
            <Field
              label="Cor subtil"
              name="brandSubtle"
              type="color"
              value={colors.subtle}
              hint={<span className="tabular-nums">{colors.subtle}</span>}
              onChange={(event) => setDraft({ ...draft, colors: { ...colors, subtle: event.target.value } })}
            />
            <Field
              label="Fundo"
              name="brandPaper"
              type="color"
              value={colors.paper}
              hint={<span className="tabular-nums">{colors.paper}</span>}
              onChange={(event) => setDraft({ ...draft, colors: { ...colors, paper: event.target.value } })}
            />
          </div>
          <div className="flex flex-wrap items-end gap-4">
            <div className="flex size-16 items-center justify-center overflow-hidden rounded-lg border border-line bg-sand">
              {preview ? <img src={preview} alt="Logótipo do lar" className="size-16 object-contain" /> : <PineLogo />}
            </div>
            <label className="block text-sm text-ink">
              <span className="mb-1.5 block font-medium">Logótipo</span>
              <input
                key={fileKey}
                name="logo"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="block text-sm"
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  if (!file) return
                  const mimeType = file.type
                  if (mimeType !== 'image/png' && mimeType !== 'image/jpeg' && mimeType !== 'image/webp') {
                    setNotice({ tone: 'danger', text: 'logótipo inválido' })
                    return
                  }
                  if (file.size > 1_500_000) {
                    setNotice({ tone: 'danger', text: 'logótipo inválido' })
                    return
                  }
                  setReadingLogo(true)
                  void readFile(file)
                    .then((dataUrl) => {
                      const contentBase64 = dataUrl.split(',')[1] ?? ''
                      setLogoChoice({ originalName: file.name, mimeType, contentBase64 })
                      setPreview(dataUrl)
                    })
                    .catch(() => setNotice({ tone: 'danger', text: 'logótipo inválido' }))
                    .finally(() => setReadingLogo(false))
                }}
              />
            </label>
            <Btn
              type="button"
              tone="neutral"
              onClick={() => {
                setLogoChoice('clear')
                setPreview(null)
                setFileKey((value) => value + 1)
              }}
            >
              Remover logótipo
            </Btn>
          </div>
        </section>
        <div>
          <Btn type="submit" disabled={pending || readingLogo}>
            {pending ? 'A guardar' : 'Guardar ficha'}
          </Btn>
        </div>
      </form>

      <section className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-lg">Feriados</h3>
          <Btn type="button" onClick={() => setSheetOpen(true)}>
            Novo feriado
          </Btn>
        </div>
        <DataTable
          rows={holidays}
          columns={[
            { key: 'date', header: 'Data', numeric: true, cell: (row) => row.holidayDate },
            { key: 'name', header: 'Nome', cell: (row) => row.name },
            {
              key: 'scope',
              header: 'Âmbito',
              cell: (row) => <StatusBadge tone={SCOPE_TONE[row.scope]}>{SCOPE_LABEL[row.scope]}</StatusBadge>,
            },
            {
              key: 'actions',
              header: 'Ações',
              cell: (row) => (
                <Btn
                  type="button"
                  tone="danger"
                  size="sm"
                  disabled={pending}
                  aria-label={`Remover ${row.name}`}
                  onClick={() => {
                    setPending(true)
                    setNotice(null)
                    void (async () => {
                      try {
                        const result = await removeHoliday({ data: { holidayId: row.id } })
                        if (!result.ok) {
                          setNotice({ tone: 'danger', text: result.message })
                          return
                        }
                        setHolidays(result.holidays)
                        setNotice({ tone: 'success', text: 'Feriado removido.' })
                      } catch {
                        setNotice({ tone: 'danger', text: 'dados inválidos' })
                      } finally {
                        setPending(false)
                      }
                    })()
                  }}
                >
                  Remover
                </Btn>
              ),
            },
          ]}
        />
      </section>

      <Sheet open={sheetOpen} title="Novo feriado" side="right" onClose={() => setSheetOpen(false)}>
        {notice?.tone === 'danger' ? (
          <div className="px-4 pb-2">
            <Notice tone="danger">{notice.text}</Notice>
          </div>
        ) : null}
        <form
          className="flex flex-col gap-4 px-4 pb-6"
          onSubmit={(event) => {
            event.preventDefault()
            setPending(true)
            setNotice(null)
            void (async () => {
              try {
                const result = await addHoliday({
                  data: { holidayDate, name: holidayName, scope: holidayScope },
                })
                if (!result.ok) {
                  setNotice({ tone: 'danger', text: result.message })
                  return
                }
                setHolidays(result.holidays)
                setHolidayDate('')
                setHolidayName('')
                setHolidayScope('nacional')
                setSheetOpen(false)
                setNotice({ tone: 'success', text: 'Feriado acrescentado.' })
              } catch {
                setNotice({ tone: 'danger', text: 'dados inválidos' })
              } finally {
                setPending(false)
              }
            })()
          }}
        >
          <Field label="Data" name="holidayDate" type="date" value={holidayDate} onChange={(event) => setHolidayDate(event.target.value)} />
          <Field label="Nome" name="holidayName" value={holidayName} onChange={(event) => setHolidayName(event.target.value)} />
          <label className="block text-sm text-ink">
            <span className="mb-1.5 block font-medium">Âmbito</span>
            <select
              name="holidayScope"
              value={holidayScope}
              className="h-10 w-full rounded-lg border border-line bg-sand px-3 text-ink"
              onChange={(event) => setHolidayScope(event.target.value as HolidayScope)}
            >
              <option value="nacional">Nacional</option>
              <option value="municipal">Municipal</option>
              <option value="lar">Do lar</option>
            </select>
          </label>
          <Btn type="submit" disabled={pending}>
            Guardar feriado
          </Btn>
        </form>
      </Sheet>
    </div>
  )
}
