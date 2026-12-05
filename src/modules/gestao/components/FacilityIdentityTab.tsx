import { useEffect, useState } from 'react'
import { useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { DEFAULT_THEME_CONFIG, type FacilityThemeConfig } from '../../../config/theme.config.ts'
import { Btn } from '../../../ui/Btn.tsx'
import { DataTable } from '../../../ui/DataTable.tsx'
import { Field } from '../../../ui/Field.tsx'
import { Notice } from '../../../ui/Notice.tsx'
import { PineLogo } from '../../../ui/PineLogo.tsx'
import { Sheet } from '../../../ui/Sheet.tsx'
import { StatusBadge, type StatusTone } from '../../../ui/StatusBadge.tsx'
import {
  clearFacilityLogo,
  removeHoliday,
  saveFacilityBrand,
  saveFacilityLogo,
  saveFacilityProfile,
  saveHoliday,
} from '../routes/identity.ts'
import { LOGO_MAX_BYTES } from '../rules.ts'
import type { FacilityHoliday, FacilityIdentity, HolidayScope } from '../types.ts'

const HEX = /^#[0-9A-Fa-f]{6}$/

const SCOPE_LABEL: Record<HolidayScope, string> = {
  nacional: 'Nacional',
  municipal: 'Municipal',
  lar: 'Do lar',
}

const SCOPE_TONE: Record<HolidayScope, StatusTone> = {
  nacional: 'brand',
  municipal: 'warn',
  lar: 'neutral',
}

type NoticeState = { tone: 'success' | 'danger'; text: string }

type ProfileForm = {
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
}

function profileFrom(identity: FacilityIdentity): ProfileForm {
  return {
    name: identity.name,
    legalName: identity.legalName,
    taxId: identity.taxId,
    address: identity.address,
    postalCode: identity.postalCode,
    city: identity.city,
    municipality: identity.municipality,
    phone: identity.phone,
    email: identity.email,
    invoiceSeriesPrefix: identity.invoiceSeriesPrefix,
    launchOn: identity.launchOn,
    visitHoursStart: identity.visitHoursStart,
    visitHoursEnd: identity.visitHoursEnd,
  }
}

function formatHolidayDate(iso: string): string {
  const [year, month, day] = iso.split('-')
  if (!year || !month || !day) return iso
  return `${day}/${month}/${year}`
}

function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = String(reader.result ?? '')
      const comma = result.indexOf(',')
      resolve(comma >= 0 ? result.slice(comma + 1) : result)
    }
    reader.onerror = () => reject(reader.error ?? new Error('Não foi possível ler o ficheiro.'))
    reader.readAsDataURL(file)
  })
}

function logoMime(file: File): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  if (file.type === 'image/png' || file.type === 'image/jpeg' || file.type === 'image/webp') return file.type
  const extension = file.name.split('.').pop()?.toLowerCase()
  if (extension === 'png') return 'image/png'
  if (extension === 'jpg' || extension === 'jpeg') return 'image/jpeg'
  if (extension === 'webp') return 'image/webp'
  return null
}

function messageFrom(error: unknown): string {
  return error instanceof Error && error.message ? error.message : 'Não foi possível gravar.'
}

export function FacilityIdentityTab({
  identity,
  colors,
  onColors,
}: {
  identity: FacilityIdentity
  colors: FacilityThemeConfig['colors']
  onColors: (colors: FacilityThemeConfig['colors']) => void
}) {
  const router = useRouter()
  const saveProfile = useServerFn(saveFacilityProfile)
  const saveBrand = useServerFn(saveFacilityBrand)
  const saveLogo = useServerFn(saveFacilityLogo)
  const removeLogo = useServerFn(clearFacilityLogo)
  const createHolidayFn = useServerFn(saveHoliday)
  const deleteHolidayFn = useServerFn(removeHoliday)
  const [profile, setProfile] = useState(() => profileFrom(identity))
  const [notice, setNotice] = useState<NoticeState | null>(null)
  const [profilePending, setProfilePending] = useState(false)
  const [brandPending, setBrandPending] = useState(false)
  const [logoPending, setLogoPending] = useState(false)
  const [holidayPending, setHolidayPending] = useState(false)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [holidayDate, setHolidayDate] = useState('')
  const [holidayName, setHolidayName] = useState('')
  const [scope, setScope] = useState<HolidayScope>('nacional')
  const profileKey = JSON.stringify(profileFrom(identity))

  useEffect(() => {
    setProfile(profileFrom(identity))
  }, [profileKey])

  const colorsValid =
    HEX.test(colors.pine) && HEX.test(colors.pineDeep) && HEX.test(colors.pineSubtle) && HEX.test(colors.paper)

  function setColor(key: keyof FacilityThemeConfig['colors'], value: string) {
    onColors({ ...colors, [key]: value })
  }

  async function afterSave(result: { ok: true } | { ok: false; message: string }, success: string) {
    if (!result.ok) {
      setNotice({ tone: 'danger', text: result.message })
      return
    }
    setNotice({ tone: 'success', text: success })
    await router.invalidate()
  }

  return (
    <div className="flex flex-col gap-6">
      {notice ? (
        <div className="pointer-events-none fixed top-16 right-0 left-0 z-[60] md:left-64">
          <div className="pointer-events-auto mx-auto max-w-7xl px-4 md:px-8">
            <Notice tone={notice.tone}>{notice.text}</Notice>
          </div>
        </div>
      ) : null}

      <section className="flex flex-col gap-4 rounded-xl border border-line bg-sand p-4 md:p-6">
        <h2 className="text-lg">Dados institucionais e horário de visitas</h2>
        <form
          className="grid gap-4 md:grid-cols-2"
          onSubmit={async (event) => {
            event.preventDefault()
            setProfilePending(true)
            try {
              const result = await saveProfile({ data: profile })
              await afterSave(result, 'Dados do lar gravados.')
            } catch (error) {
              setNotice({ tone: 'danger', text: messageFrom(error) })
            } finally {
              setProfilePending(false)
            }
          }}
        >
          <Field label="Nome do lar" name="name" required maxLength={160} value={profile.name} onChange={(event) => setProfile({ ...profile, name: event.target.value })} />
          <Field label="Denominação legal" name="legalName" maxLength={160} value={profile.legalName} onChange={(event) => setProfile({ ...profile, legalName: event.target.value })} />
          <Field label="NIF" name="taxId" maxLength={32} value={profile.taxId} onChange={(event) => setProfile({ ...profile, taxId: event.target.value })} />
          <Field label="Telefone" name="phone" type="tel" maxLength={40} value={profile.phone} onChange={(event) => setProfile({ ...profile, phone: event.target.value })} />
          <div className="md:col-span-2">
            <Field label="Morada" name="address" maxLength={240} value={profile.address} onChange={(event) => setProfile({ ...profile, address: event.target.value })} />
          </div>
          <Field label="Código postal" name="postalCode" maxLength={16} value={profile.postalCode} onChange={(event) => setProfile({ ...profile, postalCode: event.target.value })} />
          <Field label="Localidade" name="city" maxLength={80} value={profile.city} onChange={(event) => setProfile({ ...profile, city: event.target.value })} />
          <Field label="Concelho" name="municipality" maxLength={80} value={profile.municipality} onChange={(event) => setProfile({ ...profile, municipality: event.target.value })} />
          <Field label="Email" name="email" type="email" maxLength={160} value={profile.email} onChange={(event) => setProfile({ ...profile, email: event.target.value })} />
          <Field label="Série de faturação" name="invoiceSeriesPrefix" required maxLength={10} spellCheck={false} value={profile.invoiceSeriesPrefix} onChange={(event) => setProfile({ ...profile, invoiceSeriesPrefix: event.target.value })} hint="1 a 10 caracteres alfanuméricos, por exemplo FT." />
          <Field label="Data de arranque" name="launchOn" type="date" value={profile.launchOn} onChange={(event) => setProfile({ ...profile, launchOn: event.target.value })} />
          <Field label="Visitas desde" name="visitHoursStart" type="time" required step={60} value={profile.visitHoursStart} onChange={(event) => setProfile({ ...profile, visitHoursStart: event.target.value })} />
          <Field label="Visitas até" name="visitHoursEnd" type="time" required step={60} value={profile.visitHoursEnd} onChange={(event) => setProfile({ ...profile, visitHoursEnd: event.target.value })} />
          <div className="md:col-span-2">
            <Btn type="submit" disabled={profilePending}>
              {profilePending ? 'A gravar' : 'Gravar dados'}
            </Btn>
          </div>
        </form>
      </section>

      <section className="flex flex-col gap-4 rounded-xl border border-line bg-sand p-4 md:p-6">
        <h2 className="text-lg">Identidade white-label</h2>
        <div className="rounded-xl border border-line p-4">
          <p className="mb-3 text-sm font-medium">Pré-visualização</p>
          <div className="flex h-14 items-center gap-3 rounded-lg px-4" style={{ background: colorsValid ? colors.pine : DEFAULT_THEME_CONFIG.colors.pine, color: colorsValid ? colors.paper : DEFAULT_THEME_CONFIG.colors.paper }}>
            {identity.logoUrl ? <img src={identity.logoUrl} alt="" className="size-8 object-contain" /> : <PineLogo />}
            <span className="truncate font-semibold">{identity.name}</span>
          </div>
        </div>
        <form
          className="grid gap-4 md:grid-cols-2"
          onSubmit={async (event) => {
            event.preventDefault()
            setBrandPending(true)
            try {
              const result = await saveBrand({
                data: {
                  brandPrimaryHex: colors.pine,
                  brandPrimaryDeepHex: colors.pineDeep,
                  brandSubtleHex: colors.pineSubtle,
                  brandPaperHex: colors.paper,
                },
              })
              await afterSave(result, 'Identidade visual gravada.')
            } catch (error) {
              setNotice({ tone: 'danger', text: messageFrom(error) })
            } finally {
              setBrandPending(false)
            }
          }}
        >
          <ColorField label="Verde pinheiro" hint="pine" value={colors.pine} onChange={(value) => setColor('pine', value)} />
          <ColorField label="Verde profundo" hint="pineDeep" value={colors.pineDeep} onChange={(value) => setColor('pineDeep', value)} />
          <ColorField label="Verde suave" hint="pineSubtle" value={colors.pineSubtle} onChange={(value) => setColor('pineSubtle', value)} />
          <ColorField label="Papel" hint="paper" value={colors.paper} onChange={(value) => setColor('paper', value)} />
          <div className="flex flex-wrap gap-2 md:col-span-2">
            <Btn type="submit" disabled={brandPending || !colorsValid}>
              {brandPending ? 'A gravar' : 'Gravar identidade'}
            </Btn>
            <Btn
              type="button"
              tone="neutral"
              onClick={() => onColors({ ...DEFAULT_THEME_CONFIG.colors })}
            >
              Repor Pinheiro Manso
            </Btn>
          </div>
        </form>
        <div className="flex flex-col gap-3 border-t border-line pt-4">
          <div className="flex items-center gap-3">
            {identity.logoUrl ? (
              <img src={identity.logoUrl} alt="Logotipo do lar" className="size-12 rounded-lg object-contain" />
            ) : (
              <PineLogo className="size-12 text-pine" />
            )}
            <div>
              <p className="text-sm font-medium">Logotipo</p>
              <p className="text-sm text-mist">PNG, JPEG ou WebP até 2 MB.</p>
            </div>
          </div>
          <label className="block text-sm text-ink">
            <span className="mb-1.5 block font-medium">Carregar logotipo</span>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              disabled={logoPending}
              className="block w-full text-sm file:mr-3 file:h-10 file:rounded-lg file:border-0 file:bg-pine file:px-4 file:text-sm file:font-medium file:text-sand"
              onChange={async (event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (!file) return
                const mimeType = logoMime(file)
                if (!mimeType) {
                  setNotice({ tone: 'danger', text: 'O logotipo tem de ser PNG, JPEG ou WebP.' })
                  return
                }
                if (file.size > LOGO_MAX_BYTES) {
                  setNotice({ tone: 'danger', text: 'O logotipo não pode exceder 2 MB.' })
                  return
                }
                setLogoPending(true)
                try {
                  const base64Data = await readFile(file)
                  const result = await saveLogo({ data: { originalName: file.name, mimeType, base64Data } })
                  await afterSave(result, 'Logotipo atualizado.')
                } catch (error) {
                  setNotice({ tone: 'danger', text: messageFrom(error) })
                } finally {
                  setLogoPending(false)
                }
              }}
            />
          </label>
          {identity.logoUrl ? (
            <div>
              <Btn
                tone="danger"
                disabled={logoPending}
                onClick={async () => {
                  setLogoPending(true)
                  try {
                    const result = await removeLogo()
                    await afterSave(result, 'Logotipo removido.')
                  } catch (error) {
                    setNotice({ tone: 'danger', text: messageFrom(error) })
                  } finally {
                    setLogoPending(false)
                  }
                }}
              >
                Remover logotipo
              </Btn>
            </div>
          ) : null}
        </div>
      </section>

      <section className="flex flex-col gap-4 rounded-xl border border-line bg-sand p-4 md:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg">Feriados do lar</h2>
          <Btn
            onClick={() => {
              setHolidayDate('')
              setHolidayName('')
              setScope('nacional')
              setSheetOpen(true)
            }}
          >
            Adicionar feriado
          </Btn>
        </div>
        <DataTable<FacilityHoliday>
          columns={[
            { key: 'date', header: 'Data', numeric: true, cell: (row) => formatHolidayDate(row.holidayDate) },
            { key: 'name', header: 'Nome', cell: (row) => row.name },
            {
              key: 'scope',
              header: 'Âmbito',
              cell: (row) => <StatusBadge tone={SCOPE_TONE[row.scope]}>{SCOPE_LABEL[row.scope]}</StatusBadge>,
            },
            {
              key: 'remove',
              header: 'Ação',
              cell: (row) => (
                <Btn
                  size="sm"
                  tone="danger"
                  disabled={holidayPending}
                  onClick={async () => {
                    setHolidayPending(true)
                    try {
                      const result = await deleteHolidayFn({ data: { id: row.id } })
                      await afterSave(result, 'Feriado removido.')
                    } catch (error) {
                      setNotice({ tone: 'danger', text: messageFrom(error) })
                    } finally {
                      setHolidayPending(false)
                    }
                  }}
                >
                  Remover
                </Btn>
              ),
            },
          ]}
          rows={identity.holidays}
        />
      </section>

      <Sheet side="right" open={sheetOpen} title="Adicionar feriado" onClose={() => setSheetOpen(false)}>
        <form
          className="flex flex-col gap-4 px-4 pb-6"
          onSubmit={async (event) => {
            event.preventDefault()
            setHolidayPending(true)
            try {
              const result = await createHolidayFn({ data: { holidayDate, name: holidayName, scope } })
              if (!result.ok) {
                setNotice({ tone: 'danger', text: result.message })
                return
              }
              setSheetOpen(false)
              setNotice({ tone: 'success', text: 'Feriado adicionado.' })
              await router.invalidate()
            } catch (error) {
              setNotice({ tone: 'danger', text: messageFrom(error) })
            } finally {
              setHolidayPending(false)
            }
          }}
        >
          <Field label="Data" name="holidayDate" type="date" required value={holidayDate} onChange={(event) => setHolidayDate(event.target.value)} />
          <Field label="Nome" name="holidayName" required maxLength={120} value={holidayName} onChange={(event) => setHolidayName(event.target.value)} />
          <div>
            <span className="mb-1.5 block text-sm font-medium">Âmbito</span>
            <div className="flex flex-wrap gap-2">
              {(Object.keys(SCOPE_LABEL) as HolidayScope[]).map((item) => (
                <Btn key={item} type="button" tone={scope === item ? 'primary' : 'neutral'} onClick={() => setScope(item)}>
                  {SCOPE_LABEL[item]}
                </Btn>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Btn type="submit" disabled={holidayPending}>
              {holidayPending ? 'A gravar' : 'Adicionar'}
            </Btn>
            <Btn type="button" tone="neutral" onClick={() => setSheetOpen(false)}>
              Cancelar
            </Btn>
          </div>
        </form>
      </Sheet>
    </div>
  )
}

function ColorField({
  label,
  hint,
  value,
  onChange,
}: {
  label: string
  hint: string
  value: string
  onChange: (value: string) => void
}) {
  return (
    <div className="flex items-end gap-3">
      <div className="min-w-0 flex-1">
        <Field label={label} hint={hint} spellCheck={false} maxLength={7} value={value} onChange={(event) => onChange(event.target.value)} />
      </div>
      <input
        aria-label={`Escolher ${label}`}
        type="color"
        value={HEX.test(value) ? value : '#000000'}
        onChange={(event) => onChange(event.target.value)}
        className="mb-6 h-10 w-12 shrink-0 rounded-lg border border-line bg-sand"
      />
    </div>
  )
}
