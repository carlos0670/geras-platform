import { useEffect, useState } from 'react'
import { useServerFn } from '@tanstack/react-start'
import { Btn } from '../../../ui/Btn.tsx'
import { DataTable, type DataTableColumn } from '../../../ui/DataTable.tsx'
import { Field } from '../../../ui/Field.tsx'
import { Notice } from '../../../ui/Notice.tsx'
import { Sheet } from '../../../ui/Sheet.tsx'
import { StatusBadge } from '../../../ui/StatusBadge.tsx'
import { SearchField } from '../../../ui/SearchField.tsx'
import { residentStatuses, stayRegimes, type ResidentBoard, type ResidentFile, type ResidentStatus, type StayRegime } from '../schemas.ts'
import { todayLisbon } from '../rules.ts'
import { readDraft, writeDraft } from './draft.ts'
import { formatIsoDate } from './display-units.ts'
import { FormStack, SelectField } from '../../../ui/fields.tsx'
import { regimeLabel, regimeTone, residentLabel, residentTone } from './labels.ts'
import { loadResidentPharmacyFn, loadResidentsFn, saveResidentFn, setWatchFn } from './clinica-fns.ts'

type NoticeState = { tone: 'danger' | 'success'; text: string }

type FamilyDraft = {
  key: string
  id: string | null
  fullName: string
  relation: string
  phone: string
  email: string
  taxId: string
  billingAddress: string
  financial: boolean
}

type ResidentDraft = {
  id: string | null
  fullName: string
  title: string
  birthDate: string
  taxId: string
  healthNumber: string
  idDocument: string
  admittedOn: string
  status: ResidentStatus
  dischargedOn: string
  stayRegime: StayRegime
  roomId: string
  residentTypeId: string
  notes: string
  families: FamilyDraft[]
}

const DRAFT_SLOT = 'resident-new'

function emptyFamily(key: string, financial: boolean): FamilyDraft {
  return { key, id: null, fullName: '', relation: '', phone: '', email: '', taxId: '', billingAddress: '', financial }
}

function emptyDraft(): ResidentDraft {
  return {
    id: null,
    fullName: '',
    title: '',
    birthDate: '',
    taxId: '',
    healthNumber: '',
    idDocument: '',
    admittedOn: todayLisbon(),
    status: 'ativo',
    dischargedOn: '',
    stayRegime: 'permanente',
    roomId: '',
    residentTypeId: '',
    notes: '',
    families: [],
  }
}

function draftFrom(file: ResidentFile): ResidentDraft {
  return {
    id: file.id,
    fullName: file.fullName,
    title: file.title ?? '',
    birthDate: file.birthDate ?? '',
    taxId: file.taxId ?? '',
    healthNumber: file.healthNumber ?? '',
    idDocument: file.idDocument ?? '',
    admittedOn: file.admittedOn,
    status: file.status,
    dischargedOn: file.dischargedOn ?? '',
    stayRegime: file.stayRegime,
    roomId: file.roomId ?? '',
    residentTypeId: file.residentTypeId ?? '',
    notes: file.notes ?? '',
    families: file.families.map((family, index) => ({
      key: `familia-${index + 1}`,
      id: family.id,
      fullName: family.fullName,
      relation: family.relation,
      phone: family.phone ?? '',
      email: family.email ?? '',
      taxId: family.taxId ?? '',
      billingAddress: family.billingAddress ?? '',
      financial: family.financialResponsible,
    })),
  }
}

export function ResidentsPanel({
  staffId,
  writeResident,
  watchResident,
}: {
  staffId: string
  writeResident: boolean
  watchResident: boolean
}) {
  const load = useServerFn(loadResidentsFn)
  const loadPharmacy = useServerFn(loadResidentPharmacyFn)
  const [pharmacy, setPharmacy] = useState<string[]>([])
  const save = useServerFn(saveResidentFn)
  const watch = useServerFn(setWatchFn)
  const [board, setBoard] = useState<ResidentBoard | null>(null)
  const [editor, setEditor] = useState<ResidentDraft | null>(null)
  const [notice, setNotice] = useState<NoticeState | null>(null)
  const [pending, setPending] = useState(false)
  const [familySeq, setFamilySeq] = useState(1)
  const [generateTicket, setGenerateTicket] = useState(true)
  const [showSectorNotes, setShowSectorNotes] = useState(false)
  const [search, setSearch] = useState('')
  const [regimeFilter, setRegimeFilter] = useState<'' | StayRegime>('')
  const [statusFilter, setStatusFilter] = useState<'' | ResidentStatus>('')
  const [sectorNotes, setSectorNotes] = useState<{
    rececao: string
    financeiro: string
    manutencao: string
    enfermagem: string
    cuidados: string
  }>({ rececao: '', financeiro: '', manutencao: '', enfermagem: '', cuidados: '' })

  useEffect(() => {
    const residentId = editor?.id
    if (!residentId) {
      setPharmacy([])
      return
    }
    let active = true
    void loadPharmacy({ data: { residentId } }).then((result) => {
      if (!active || !result.ok) return
      setPharmacy(result.lines.map((line) => `${line.itemName}${line.low ? ' · stock baixo' : ''}`))
    })
    return () => {
      active = false
    }
  }, [editor?.id, loadPharmacy])

  useEffect(() => {
    let active = true
    void load().then((result) => {
      if (!active) return
      if (!result.ok) {
        setNotice({ tone: 'danger', text: result.message })
        return
      }
      setBoard(result.board)
    })
    return () => {
      active = false
    }
  }, [load])

  function openNew() {
    const saved = readDraft(staffId, DRAFT_SLOT)
    if (saved) {
      try {
        const parsed = JSON.parse(saved) as ResidentDraft
        if (!stayRegimes.includes(parsed.stayRegime)) parsed.stayRegime = 'permanente'
        setEditor(parsed)
        return
      } catch {
        writeDraft(staffId, DRAFT_SLOT, '')
      }
    }
    setEditor(emptyDraft())
  }

  function update(next: ResidentDraft) {
    setEditor(next)
    if (!next.id) writeDraft(staffId, DRAFT_SLOT, JSON.stringify(next))
  }

  const columns: Array<DataTableColumn<ResidentFile>> = [
    {
      key: 'nome',
      header: 'Nome',
      cell: (row) => (
        <span className="flex items-center gap-2">
          {row.fullName}
          {row.watch ? <StatusBadge tone="warn">Vigilância</StatusBadge> : null}
        </span>
      ),
    },
    { key: 'quarto', header: 'Quarto', cell: (row) => row.roomLabel },
    {
      key: 'regime',
      header: 'Regime',
      cell: (row) => <StatusBadge tone={regimeTone(row.stayRegime)}>{regimeLabel(row.stayRegime)}</StatusBadge>,
    },
    { key: 'tipo', header: 'Tipo', cell: (row) => row.typeName },
    { key: 'admissao', header: 'Admissão', numeric: true, cell: (row) => formatIsoDate(row.admittedOn) },
    {
      key: 'estado',
      header: 'Estado',
      cell: (row) => <StatusBadge tone={residentTone(row.status)}>{residentLabel(row.status)}</StatusBadge>,
    },
    { key: 'responsavel', header: 'Responsável', cell: (row) => row.financialResponsible ?? '—' },
    {
      key: 'acoes',
      header: '',
      cell: (row) => (
        <span className="flex justify-end gap-2">
          <Btn size="sm" tone="neutral" onClick={() => setEditor(draftFrom(row))}>
            Ficha
          </Btn>
          {watchResident ? (
            <Btn
              size="sm"
              tone="neutral"
              disabled={pending}
              onClick={() => {
                setPending(true)
                setNotice(null)
                void watch({ data: { residentId: row.id, watch: !row.watch } })
                  .then((result) => {
                    if (!result.ok) {
                      setNotice({ tone: 'danger', text: result.message })
                      return
                    }
                    setBoard(result.board)
                    setNotice({ tone: 'success', text: row.watch ? 'Vigilância retirada.' : 'Vigilância ativada.' })
                  })
                  .catch(() => setNotice({ tone: 'danger', text: 'dados inválidos' }))
                  .finally(() => setPending(false))
              }}
            >
              {row.watch ? 'Retirar vigilância' : 'Vigiar'}
            </Btn>
          ) : null}
        </span>
      ),
    },
  ]

  const leaving = editor?.status === 'alta' || editor?.status === 'obito'
  const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const needle = normalize(search)
  const filteredResidents = (board?.residents ?? []).filter((resident) => {
    if (regimeFilter && resident.stayRegime !== regimeFilter) return false
    if (statusFilter && resident.status !== statusFilter) return false
    if (!needle) return true
    return normalize(`${resident.fullName} ${resident.roomLabel} ${resident.financialResponsible ?? ''}`).includes(needle)
  })

  return (
    <div className="mt-6 flex flex-col gap-4">
      {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-mist">Fichas do lar, quarto, tipo e familiar responsável.</p>
        {writeResident ? (
          <Btn onClick={openNew}>Admitir utente</Btn>
        ) : null}
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        <SearchField value={search} onChange={setSearch} placeholder="Pesquisar utente, quarto ou responsável" ariaLabel="Pesquisar utentes" />
        <SelectField label="Regime" value={regimeFilter} onChange={(event) => setRegimeFilter(event.target.value as '' | StayRegime)}>
          <option value="">Todos os regimes</option>
          {stayRegimes.map((regime) => <option key={regime} value={regime}>{regimeLabel(regime)}</option>)}
        </SelectField>
        <SelectField label="Estado" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as '' | ResidentStatus)}>
          <option value="">Todos os estados</option>
          {residentStatuses.map((status) => <option key={status} value={status}>{residentLabel(status)}</option>)}
        </SelectField>
      </div>
      <DataTable
        columns={columns}
        rows={filteredResidents}
        loading={board === null}
        pageSize={20}
        emptyMessage="Nenhum utente encontrado."
      />
      <Sheet open={editor !== null} title={editor?.id ? 'Ficha do utente' : 'Admitir utente'} side="right" onClose={() => setEditor(null)}>
        {editor && board ? (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              if (!writeResident) return
              if (editor.stayRegime === 'permanente' && !editor.roomId) {
                setNotice({ tone: 'danger', text: 'escolha o quarto e o tipo' })
                return
              }
              if (!editor.residentTypeId) {
                setNotice({ tone: 'danger', text: 'escolha o tipo' })
                return
              }
              const marked = editor.families.filter((family) => family.financial).length
              if (editor.families.length > 0 && marked !== 1) {
                setNotice({ tone: 'danger', text: 'indique um responsável financeiro' })
                return
              }
              setPending(true)
              setNotice(null)
              void save({
                data: {
                  id: editor.id,
                  fullName: editor.fullName,
                  title: editor.title,
                  birthDate: editor.birthDate,
                  taxId: editor.taxId,
                  healthNumber: editor.healthNumber,
                  idDocument: editor.idDocument,
                  admittedOn: editor.admittedOn,
                  status: editor.status,
                  dischargedOn: editor.dischargedOn,
                  stayRegime: editor.stayRegime,
                  roomId: editor.roomId || null,
                  residentTypeId: editor.residentTypeId,
                  notes: editor.notes,
                  families: editor.families.map((family) => ({
                    id: family.id,
                    fullName: family.fullName,
                    relation: family.relation,
                    phone: family.phone,
                    email: family.email,
                    taxId: family.taxId,
                    billingAddress: family.billingAddress,
                    financialResponsible: family.financial,
                  })),
                  generateTicket,
                  sectorInstructions: generateTicket ? sectorNotes : undefined,
                },
              })
                .then((result) => {
                  if (!result.ok) {
                    setNotice({ tone: 'danger', text: result.message })
                    return
                  }
                  setBoard(result.board)
                  setEditor(null)
                  setSectorNotes({ rececao: '', financeiro: '', manutencao: '', enfermagem: '', cuidados: '' })
                  setShowSectorNotes(false)
                  writeDraft(staffId, DRAFT_SLOT, '')
                  setNotice({ tone: 'success', text: 'Ficha guardada.' })
                })
                .catch(() => setNotice({ tone: 'danger', text: 'dados inválidos' }))
                .finally(() => setPending(false))
            }}
          >
            <FormStack>
              {pharmacy.length > 0 ? <p className="text-sm text-mist">Farmácia: {pharmacy.join(', ')}</p> : null}
              <Field label="Nome" name="fullName" value={editor.fullName} disabled={!writeResident} onChange={(event) => update({ ...editor, fullName: event.target.value })} />
              <Field label="Tratamento (Sr. / Sra. / D.ª)" name="title" value={editor.title} disabled={!writeResident} onChange={(event) => update({ ...editor, title: event.target.value })} />
              <div className="grid gap-4 md:grid-cols-2">
                <Field label="Nascimento" name="birthDate" type="date" value={editor.birthDate} disabled={!writeResident} onChange={(event) => update({ ...editor, birthDate: event.target.value })} />
                <Field label="Admissão" name="admittedOn" type="date" value={editor.admittedOn} disabled={!writeResident} onChange={(event) => update({ ...editor, admittedOn: event.target.value })} />
              </div>
              <div className="grid gap-4 md:grid-cols-2">
                <Field label="NIF" name="taxId" value={editor.taxId} disabled={!writeResident} onChange={(event) => update({ ...editor, taxId: event.target.value })} />
                <Field label="Número de utente" name="healthNumber" value={editor.healthNumber} disabled={!writeResident} onChange={(event) => update({ ...editor, healthNumber: event.target.value })} />
              </div>
              <Field label="Documento" name="idDocument" value={editor.idDocument} disabled={!writeResident} onChange={(event) => update({ ...editor, idDocument: event.target.value })} />
              <SelectField label="Estado" name="status" value={editor.status} disabled={!writeResident} onChange={(event) => update({ ...editor, status: event.target.value as ResidentStatus })}>
                <option value="ativo">Ativo</option>
                <option value="internado">Internado</option>
                <option value="alta">Alta</option>
                <option value="obito">Óbito</option>
              </SelectField>
              {leaving ? (
                <Field label="Data de saída" name="dischargedOn" type="date" value={editor.dischargedOn} disabled={!writeResident} onChange={(event) => update({ ...editor, dischargedOn: event.target.value })} />
              ) : null}
              <SelectField
                label="Regime"
                name="stayRegime"
                value={editor.stayRegime}
                disabled={!writeResident}
                onChange={(event) => update({ ...editor, stayRegime: event.target.value as StayRegime })}
              >
                <option value="permanente">Permanente</option>
                <option value="centro_dia">Centro de Dia</option>
                <option value="fim_de_semana">Fim de semana</option>
              </SelectField>
              <SelectField label="Quarto" name="roomId" value={editor.roomId} disabled={!writeResident} onChange={(event) => update({ ...editor, roomId: event.target.value })}>
                <option value="">{editor.stayRegime === 'permanente' ? 'Escolher' : 'Sem quarto'}</option>
                {board.rooms.map((room) => (
                  <option key={room.label} value={room.id}>
                    {room.label}
                  </option>
                ))}
              </SelectField>
              <SelectField label="Tipo de utente" name="residentTypeId" value={editor.residentTypeId} disabled={!writeResident} onChange={(event) => update({ ...editor, residentTypeId: event.target.value })}>
                <option value="">Escolher</option>
                {board.residentTypes.map((type) => (
                  <option key={type.name} value={type.id}>
                    {type.name}
                  </option>
                ))}
              </SelectField>
              <Field label="Notas" name="notes" value={editor.notes} disabled={!writeResident} onChange={(event) => update({ ...editor, notes: event.target.value })} />
              {writeResident ? (
                <div className="flex flex-col gap-3 rounded-xl border border-line bg-paper p-3">
                  <label className="flex items-center gap-2 text-sm font-medium text-ink">
                    <input
                      type="checkbox"
                      checked={generateTicket}
                      onChange={(event) => setGenerateTicket(event.target.checked)}
                      className="size-4 rounded border-line"
                    />
                    Gerar ticket automático de coordenação para os setores
                  </label>
                  {generateTicket ? (
                    <div>
                      <button
                        type="button"
                        onClick={() => setShowSectorNotes((prev) => !prev)}
                        className="text-xs font-medium text-pine hover:underline"
                      >
                        {showSectorNotes ? 'Ocultar indicações iniciais por setor' : 'Adicionar indicações iniciais por setor (privadas)'}
                      </button>
                      {showSectorNotes ? (
                        <div className="mt-3 flex flex-col gap-2">
                          <Field
                            label="Receção (visitas / documentos)"
                            name="note-rececao"
                            value={sectorNotes.rececao}
                            onChange={(event) => setSectorNotes((prev) => ({ ...prev, rececao: event.target.value }))}
                          />
                          <Field
                            label="Financeiro (contrato / mensalidade)"
                            name="note-financeiro"
                            value={sectorNotes.financeiro}
                            onChange={(event) => setSectorNotes((prev) => ({ ...prev, financeiro: event.target.value }))}
                          />
                          <Field
                            label="Manutenção (grades, colchão, quarto)"
                            name="note-manutencao"
                            value={sectorNotes.manutencao}
                            onChange={(event) => setSectorNotes((prev) => ({ ...prev, manutencao: event.target.value }))}
                          />
                          <Field
                            label="Enfermagem (alergias, medicação, clínica)"
                            name="note-enfermagem"
                            value={sectorNotes.enfermagem}
                            onChange={(event) => setSectorNotes((prev) => ({ ...prev, enfermagem: event.target.value }))}
                          />
                          <Field
                            label="Cuidadora Responsável (acolhimento, dependência, rotina)"
                            name="note-cuidados"
                            value={sectorNotes.cuidados}
                            onChange={(event) => setSectorNotes((prev) => ({ ...prev, cuidados: event.target.value }))}
                          />
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}
              <div className="flex items-center justify-between">
                <h3 className="text-base">Familiares</h3>
                {writeResident ? (
                  <Btn
                    size="sm"
                    tone="neutral"
                    onClick={() => {
                      const key = `novo-${familySeq}`
                      setFamilySeq(familySeq + 1)
                      update({
                        ...editor,
                        families: [...editor.families, emptyFamily(key, editor.families.length === 0)],
                      })
                    }}
                  >
                    Acrescentar familiar
                  </Btn>
                ) : null}
              </div>
              {editor.families.map((family, index) => (
                <div key={family.key} className="flex flex-col gap-3 rounded-xl border border-line p-3">
                  <Field label="Nome do familiar" name={`family-name-${family.key}`} value={family.fullName} disabled={!writeResident} onChange={(event) => update({ ...editor, families: editor.families.map((item) => item.key === family.key ? { ...item, fullName: event.target.value } : item) })} />
                  <Field label="Relação" name={`family-relation-${family.key}`} value={family.relation} disabled={!writeResident} onChange={(event) => update({ ...editor, families: editor.families.map((item) => item.key === family.key ? { ...item, relation: event.target.value } : item) })} />
                  <div className="grid gap-4 md:grid-cols-2">
                    <Field label="Telefone" name={`family-phone-${family.key}`} value={family.phone} disabled={!writeResident} onChange={(event) => update({ ...editor, families: editor.families.map((item) => item.key === family.key ? { ...item, phone: event.target.value } : item) })} />
                    <Field label="Email" name={`family-email-${family.key}`} value={family.email} disabled={!writeResident} onChange={(event) => update({ ...editor, families: editor.families.map((item) => item.key === family.key ? { ...item, email: event.target.value } : item) })} />
                  </div>
                  <Field label="NIF do familiar" name={`family-tax-${family.key}`} value={family.taxId} disabled={!writeResident} onChange={(event) => update({ ...editor, families: editor.families.map((item) => item.key === family.key ? { ...item, taxId: event.target.value } : item) })} />
                  <Field label="Morada de faturação" name={`family-address-${family.key}`} value={family.billingAddress} disabled={!writeResident} onChange={(event) => update({ ...editor, families: editor.families.map((item) => item.key === family.key ? { ...item, billingAddress: event.target.value } : item) })} />
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="radio"
                      name="financialResponsible"
                      checked={family.financial}
                      disabled={!writeResident}
                      onChange={() => update({ ...editor, families: editor.families.map((item, itemIndex) => ({ ...item, financial: itemIndex === index })) })}
                    />
                    Responsável financeiro
                  </label>
                  {writeResident ? (
                    <Btn
                      size="sm"
                      tone="neutral"
                      onClick={() => update({ ...editor, families: editor.families.filter((item) => item.key !== family.key) })}
                    >
                      Retirar familiar
                    </Btn>
                  ) : null}
                </div>
              ))}
              {board.rooms.length === 0 ? <Notice tone="warn">Ainda não há quartos de alojamento.</Notice> : null}
              {writeResident ? (
                <Btn type="submit" disabled={pending}>
                  {pending ? 'A guardar' : 'Guardar ficha'}
                </Btn>
              ) : null}
            </FormStack>
          </form>
        ) : null}
      </Sheet>
    </div>
  )
}
