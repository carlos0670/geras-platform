import { useEffect, useState } from 'react'
import { useServerFn } from '@tanstack/react-start'
import { Btn } from '../../../ui/Btn.tsx'
import { DataTable, type DataTableColumn } from '../../../ui/DataTable.tsx'
import { Field } from '../../../ui/Field.tsx'
import { Notice } from '../../../ui/Notice.tsx'
import { Sheet } from '../../../ui/Sheet.tsx'
import { StatusBadge } from '../../../ui/StatusBadge.tsx'
import { SearchableSelect } from '../../../ui/SearchableSelect.tsx'
import type { MedLine, NoteLine, NoteStatus, NursingBoard, VitalLine } from '../schemas.ts'
import { readDraft, writeDraft } from './draft.ts'
import { celsiusToTenths, formatCelsius, formatPtDateTime, optionalWhole } from './display-units.ts'
import { AreaField, FormStack, SelectField } from '../../../ui/fields.tsx'
import { medLabel, medTone, noteLabel, noteTone } from './labels.ts'
import {
  addAddendumFn,
  administerMedFn,
  loadNursingFn,
  prescribeMedFn,
  publishNoteFn,
  recordVitalsFn,
  refuseMedFn,
  removeMedFn,
  saveNoteFn,
  signNoteFn,
  validateNoteFn,
} from './clinica-fns.ts'

type NoticeState = { tone: 'danger' | 'success' | 'warn'; text: string }

type NoteDraft = {
  id: string | null
  residentId: string
  subjective: string
  objective: string
  assessment: string
  plan: string
  status: NoteStatus | 'nova'
  addendum: string
}

const SOAP_SLOT = 'soap-nova'
type NursingTab = 'medicacao' | 'historico' | 'vitais' | 'notas'

function blankNote(residentId: string): NoteDraft {
  return { id: null, residentId, subjective: '', objective: '', assessment: '', plan: '', status: 'nova', addendum: '' }
}

export function NursingPanel({
  staffId,
  writeMeds,
  writeVitals,
  writeNote,
  signNote,
  validateNote,
}: {
  staffId: string
  writeMeds: boolean
  writeVitals: boolean
  writeNote: boolean
  signNote: boolean
  validateNote: boolean
}) {
  const load = useServerFn(loadNursingFn)
  const prescribe = useServerFn(prescribeMedFn)
  const administer = useServerFn(administerMedFn)
  const refuse = useServerFn(refuseMedFn)
  const remove = useServerFn(removeMedFn)
  const record = useServerFn(recordVitalsFn)
  const saveNote = useServerFn(saveNoteFn)
  const sign = useServerFn(signNoteFn)
  const validate = useServerFn(validateNoteFn)
  const publish = useServerFn(publishNoteFn)
  const addAddendum = useServerFn(addAddendumFn)
  const [board, setBoard] = useState<NursingBoard | null>(null)
  const [residentId, setResidentId] = useState('')
  const [subTab, setSubTab] = useState<NursingTab>('medicacao')
  const [notice, setNotice] = useState<NoticeState | null>(null)
  const [pending, setPending] = useState(false)
  const [prescribeOpen, setPrescribeOpen] = useState(false)
  const [medName, setMedName] = useState('')
  const [medDose, setMedDose] = useState('')
  const [medTime, setMedTime] = useState('')
  const [medSos, setMedSos] = useState(false)
  const [medResident, setMedResident] = useState('')
  const [reason, setReason] = useState('')
  const [sys, setSys] = useState('')
  const [dia, setDia] = useState('')
  const [glucose, setGlucose] = useState('')
  const [temperature, setTemperature] = useState('')
  const [vitalNote, setVitalNote] = useState('')
  const [note, setNote] = useState<NoteDraft | null>(null)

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

  function apply(result: { ok: true; board: NursingBoard } | { ok: false; message: string }, success: string) {
    if (!result.ok) {
      setNotice({ tone: 'danger', text: result.message })
      return
    }
    setBoard(result.board)
    setNotice({ tone: 'success', text: success })
  }

  function run(task: () => Promise<{ ok: true; board: NursingBoard } | { ok: false; message: string }>, success: string, done?: () => void) {
    setPending(true)
    setNotice(null)
    void task()
      .then((result) => {
        apply(result, success)
        if (result.ok) done?.()
      })
      .catch(() => setNotice({ tone: 'danger', text: 'dados inválidos' }))
      .finally(() => setPending(false))
  }

  const meds = (board?.meds ?? []).filter((row) => !residentId || row.residentId === residentId)
  const history = (board?.history ?? []).filter((row) => !residentId || row.residentId === residentId)
  const vitals = (board?.vitals ?? []).filter((row) => !residentId || row.residentId === residentId)
  const notes = (board?.notes ?? []).filter((row) => !residentId || row.residentId === residentId)
  const activeResidents = (board?.residents ?? []).filter((row) => row.status === 'ativo' || row.status === 'internado')

  const medColumns: Array<DataTableColumn<MedLine>> = [
    { key: 'utente', header: 'Utente', cell: (row) => row.residentName },
    { key: 'nome', header: 'Medicação', cell: (row) => row.name },
    { key: 'dose', header: 'Dose', cell: (row) => row.dose },
    { key: 'hora', header: 'Hora', numeric: true, cell: (row) => row.dueTime ?? '—' },
    { key: 'estado', header: 'Estado', cell: (row) => <StatusBadge tone={medTone(row.status)}>{medLabel(row.status)}</StatusBadge> },
    {
      key: 'acoes',
      header: '',
      cell: (row) =>
        writeMeds ? (
          <span className="flex justify-end gap-2">
            {row.status === 'aprazado' || row.status === 'sos' ? (
              <>
                <Btn size="sm" disabled={pending} onClick={() => run(() => administer({ data: { medId: row.id, reason } }), 'Medicação administrada.')}>
                  Administrar
                </Btn>
                <Btn size="sm" tone="neutral" disabled={pending} onClick={() => run(() => refuse({ data: { medId: row.id, reason } }), 'Medicação recusada.')}>
                  Recusar
                </Btn>
              </>
            ) : null}
            <Btn size="sm" tone="danger" disabled={pending} onClick={() => run(() => remove({ data: { medId: row.id, reason } }), 'Prescrição movida para o histórico.')}>
              Remover
            </Btn>
          </span>
        ) : null,
    },
  ]

  const vitalColumns: Array<DataTableColumn<VitalLine>> = [
    { key: 'quando', header: 'Quando', numeric: true, cell: (row) => formatPtDateTime(row.occurredAt) },
    { key: 'utente', header: 'Utente', cell: (row) => row.residentName },
    { key: 'ta', header: 'TA', align: 'right', numeric: true, cell: (row) => (row.sys !== null && row.dia !== null ? `${row.sys}/${row.dia}` : '—') },
    { key: 'glicemia', header: 'Glicemia', align: 'right', numeric: true, cell: (row) => (row.glucose === null ? '—' : String(row.glucose)) },
    {
      key: 'temp',
      header: 'Temperatura',
      align: 'right',
      numeric: true,
      cell: (row) => (row.tempTenths === null ? '—' : `${formatCelsius(row.tempTenths)} °C`),
    },
  ]

  const noteColumns: Array<DataTableColumn<NoteLine>> = [
    { key: 'quando', header: 'Quando', numeric: true, cell: (row) => formatPtDateTime(row.createdAt) },
    { key: 'utente', header: 'Utente', cell: (row) => row.residentName },
    { key: 'estado', header: 'Estado', cell: (row) => <StatusBadge tone={noteTone(row.status)}>{noteLabel(row.status)}</StatusBadge> },
    {
      key: 'acoes',
      header: '',
      cell: (row) => (
        <Btn
          size="sm"
          tone="neutral"
          onClick={() =>
            setNote({
              id: row.id,
              residentId: row.residentId,
              subjective: row.subjective ?? '',
              objective: row.objective ?? '',
              assessment: row.assessment ?? '',
              plan: row.plan ?? '',
              status: row.status,
              addendum: '',
            })
          }
        >
          Abrir
        </Btn>
      ),
    },
  ]

  function openNote() {
    const saved = readDraft(staffId, SOAP_SLOT)
    const base = blankNote(residentId)
    if (saved) {
      try {
        const parsed = JSON.parse(saved) as NoteDraft
        setNote({ ...base, ...parsed, id: null, status: 'nova' })
        return
      } catch {
        writeDraft(staffId, SOAP_SLOT, '')
      }
    }
    setNote(base)
  }

  const mutable = note?.status === 'nova' || note?.status === 'rascunho'
  const formal = board?.mode === 'formal'

  return (
    <div className="mt-6 flex flex-col gap-6">
      {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}
      {board ? (
        <p className="text-sm text-mist">
          Modo SOAP {formal ? 'formal' : 'simplificado'}. Limiar de temperatura{' '}
          <span className="tabular-nums">{formatCelsius(board.tempHighTenths)} °C</span>.
        </p>
      ) : (
        <p className="text-mist">A carregar a enfermaria.</p>
      )}
      <SearchableSelect
        label="Utente"
        value={residentId}
        onChange={setResidentId}
        clearable
        placeholder="Todos os utentes"
        emptyLabel="Nenhum utente encontrado."
        options={(board?.residents ?? []).map((resident) => ({
          value: resident.id,
          label: resident.fullName,
          keywords: resident.fullName,
        }))}
      />
      <div role="tablist" aria-label="Secções da enfermaria" className="flex flex-wrap gap-2">
        {([
          ['medicacao', `Medicação (${meds.length})`],
          ['historico', `Histórico (${history.length})`],
          ['vitais', `Sinais vitais (${vitals.length})`],
          ['notas', `Notas SOAP (${notes.length})`],
        ] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={subTab === id}
            className={`h-10 rounded-lg px-3 text-sm font-medium ${subTab === id ? 'bg-pine text-sand' : 'border border-line bg-sand text-ink'}`}
            onClick={() => setSubTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {subTab === 'medicacao' ? (
      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-lg">Medicação</h3>
          {writeMeds ? <Btn onClick={() => { setMedResident(residentId); setPrescribeOpen(true) }}>Prescrever</Btn> : null}
        </div>
        {writeMeds ? (
          <Field label="Motivo da recusa ou da remoção" name="medReason" value={reason} onChange={(event) => setReason(event.target.value)} />
        ) : null}
        <DataTable columns={medColumns} rows={meds} loading={board === null} />
      </section>
      ) : null}
      {subTab === 'historico' ? (
      <section className="flex flex-col gap-3">
        <h3 className="text-lg">Histórico de prescrições</h3>
        <DataTable
          columns={[
            { key: 'utente', header: 'Utente', cell: (row) => row.residentName },
            { key: 'nome', header: 'Medicação', cell: (row) => row.name },
            { key: 'dose', header: 'Dose', cell: (row) => row.dose },
            { key: 'motivo', header: 'Motivo', cell: (row) => row.reason ?? '—' },
            { key: 'quando', header: 'Removida', numeric: true, cell: (row) => formatPtDateTime(row.removedAt) },
          ]}
          rows={history}
          loading={board === null}
        />
      </section>
      ) : null}
      {subTab === 'vitais' ? (
      <section className="flex flex-col gap-3">
        <h3 className="text-lg">Sinais vitais</h3>
        {writeVitals ? (
          <form
            className="grid gap-4 md:grid-cols-2"
            onSubmit={(event) => {
              event.preventDefault()
              const target = residentId
              if (!target) {
                setNotice({ tone: 'danger', text: 'escolha o utente' })
                return
              }
              const sysValue = optionalWhole(sys, 40, 260)
              const diaValue = optionalWhole(dia, 20, 180)
              const glucoseValue = optionalWhole(glucose, 20, 600)
              const tempText = temperature.trim()
              const tempValue = tempText === '' ? null : celsiusToTenths(tempText)
              if (sysValue === 'invalid' || diaValue === 'invalid' || glucoseValue === 'invalid' || (tempText !== '' && tempValue === null)) {
                setNotice({ tone: 'danger', text: 'dados inválidos' })
                return
              }
              if (sysValue === null && diaValue === null && glucoseValue === null && tempValue === null) {
                setNotice({ tone: 'danger', text: 'indique pelo menos um sinal vital' })
                return
              }
              run(
                () => record({ data: { residentId: target, sys: sysValue, dia: diaValue, glucose: glucoseValue, tempTenths: tempValue, note: vitalNote } }),
                'Sinais vitais registados.',
                () => {
                  setSys('')
                  setDia('')
                  setGlucose('')
                  setTemperature('')
                  setVitalNote('')
                },
              )
            }}
          >
            <Field label="Sistólica" name="sys" inputMode="numeric" className="tabular-nums text-right" value={sys} onChange={(event) => setSys(event.target.value)} />
            <Field label="Diastólica" name="dia" inputMode="numeric" className="tabular-nums text-right" value={dia} onChange={(event) => setDia(event.target.value)} />
            <Field label="Glicemia" name="glucose" inputMode="numeric" className="tabular-nums text-right" value={glucose} onChange={(event) => setGlucose(event.target.value)} />
            <Field
              label="Temperatura (°C)"
              name="temperature"
              inputMode="decimal"
              className="tabular-nums text-right"
              placeholder="37,8"
              hint="Exemplo: 37,8 °C."
              value={temperature}
              onChange={(event) => setTemperature(event.target.value)}
              onBlur={(event) => {
                const tenths = celsiusToTenths(event.target.value)
                if (tenths !== null) setTemperature(formatCelsius(tenths))
              }}
            />
            <Field label="Nota do registo" name="vitalNote" value={vitalNote} onChange={(event) => setVitalNote(event.target.value)} />
            <div className="md:col-span-2">
              <Btn type="submit" disabled={pending}>Registar sinais</Btn>
            </div>
          </form>
        ) : null}
        <DataTable columns={vitalColumns} rows={vitals} loading={board === null} />
      </section>
      ) : null}
      {subTab === 'notas' ? (
      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-lg">Notas SOAP</h3>
          {writeNote ? <Btn onClick={openNote}>Nova nota</Btn> : null}
        </div>
        <DataTable columns={noteColumns} rows={notes} loading={board === null} />
      </section>
      ) : null}
      <Sheet open={prescribeOpen} title="Prescrever" side="right" onClose={() => setPrescribeOpen(false)}>
        <form
          onSubmit={(event) => {
            event.preventDefault()
            if (!medResident) {
              setNotice({ tone: 'danger', text: 'escolha o utente' })
              return
            }
            run(
              () => prescribe({ data: { residentId: medResident, name: medName, dose: medDose, dueTime: medTime, sos: medSos } }),
              'Prescrição guardada.',
              () => {
                setPrescribeOpen(false)
                setMedName('')
                setMedDose('')
                setMedTime('')
                setMedSos(false)
              },
            )
          }}
        >
          <FormStack>
            <SearchableSelect
              label="Utente"
              value={medResident}
              onChange={setMedResident}
              placeholder="Escolher"
              emptyLabel="Nenhum utente encontrado."
              options={activeResidents.map((resident) => ({
                value: resident.id,
                label: resident.fullName,
                keywords: resident.fullName,
              }))}
            />
            <Field label="Medicação" name="medName" value={medName} onChange={(event) => setMedName(event.target.value)} />
            <Field label="Dose" name="medDose" value={medDose} onChange={(event) => setMedDose(event.target.value)} />
            <Field label="Hora" name="medTime" value={medTime} onChange={(event) => setMedTime(event.target.value)} />
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={medSos} onChange={(event) => setMedSos(event.target.checked)} />
              SOS
            </label>
            <Btn type="submit" disabled={pending}>Guardar prescrição</Btn>
          </FormStack>
        </form>
      </Sheet>
      <Sheet open={note !== null} title="Nota SOAP" side="right" onClose={() => setNote(null)}>
        {note ? (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              if (!note.residentId) {
                setNotice({ tone: 'danger', text: 'escolha o utente' })
                return
              }
              run(
                () =>
                  saveNote({
                    data: {
                      id: note.id,
                      residentId: note.residentId,
                      subjective: note.subjective,
                      objective: note.objective,
                      assessment: note.assessment,
                      plan: note.plan,
                    },
                  }),
                'Rascunho guardado.',
                () => {
                  writeDraft(staffId, SOAP_SLOT, '')
                  setNote(null)
                },
              )
            }}
          >
            <FormStack>
              {note.status !== 'nova' ? <StatusBadge tone={noteTone(note.status)}>{noteLabel(note.status)}</StatusBadge> : null}
              {!note.id ? (
                <SearchableSelect
                  label="Utente"
                  value={note.residentId}
                  onChange={(residentId) => setNote({ ...note, residentId })}
                  placeholder="Escolher"
                  emptyLabel="Nenhum utente encontrado."
                  options={activeResidents.map((resident) => ({
                    value: resident.id,
                    label: resident.fullName,
                    keywords: resident.fullName,
                  }))}
                />
              ) : null}
              <AreaField label="Subjetivo" name="subjective" rows={3} value={note.subjective} readOnly={!mutable || !writeNote} onChange={(event) => {
                const next = { ...note, subjective: event.target.value }
                setNote(next)
                if (!next.id) writeDraft(staffId, SOAP_SLOT, JSON.stringify(next))
              }} />
              <AreaField label="Objetivo" name="objective" rows={3} value={note.objective} readOnly={!mutable || !writeNote} onChange={(event) => {
                const next = { ...note, objective: event.target.value }
                setNote(next)
                if (!next.id) writeDraft(staffId, SOAP_SLOT, JSON.stringify(next))
              }} />
              <AreaField label="Avaliação" name="assessment" rows={3} value={note.assessment} readOnly={!mutable || !writeNote} onChange={(event) => {
                const next = { ...note, assessment: event.target.value }
                setNote(next)
                if (!next.id) writeDraft(staffId, SOAP_SLOT, JSON.stringify(next))
              }} />
              <AreaField label="Plano" name="plan" rows={3} value={note.plan} readOnly={!mutable || !writeNote} onChange={(event) => {
                const next = { ...note, plan: event.target.value }
                setNote(next)
                if (!next.id) writeDraft(staffId, SOAP_SLOT, JSON.stringify(next))
              }} />
              {mutable && writeNote ? <Btn type="submit" disabled={pending}>Guardar rascunho</Btn> : null}
              {note.id && note.status === 'rascunho' && formal && signNote ? (
                <Btn type="button" disabled={pending} onClick={() => run(() => sign({ data: { noteId: note.id! } }), 'Nota assinada.', () => setNote(null))}>
                  Assinar
                </Btn>
              ) : null}
              {note.id && note.status === 'assinada' && formal && validateNote ? (
                <Btn type="button" disabled={pending} onClick={() => run(() => validate({ data: { noteId: note.id! } }), 'Nota validada.', () => setNote(null))}>
                  Validar
                </Btn>
              ) : null}
              {note.id && note.status === 'rascunho' && !formal && writeNote ? (
                <Btn type="button" disabled={pending} onClick={() => run(() => publish({ data: { noteId: note.id! } }), 'Nota publicada.', () => setNote(null))}>
                  Publicar
                </Btn>
              ) : null}
              {note.id && note.status !== 'rascunho' && note.status !== 'nova' && signNote ? (
                <>
                  <AreaField label="Adenda" name="addendum" rows={3} value={note.addendum} onChange={(event) => setNote({ ...note, addendum: event.target.value })} />
                  <Btn
                    type="button"
                    disabled={pending}
                    onClick={() => run(() => addAddendum({ data: { noteId: note.id!, body: note.addendum } }), 'Adenda guardada.', () => setNote(null))}
                  >
                    Guardar adenda
                  </Btn>
                </>
              ) : null}
              {(board?.notes.find((row) => row.id === note.id)?.addenda ?? []).map((item) => (
                <p key={item.createdAt} className="rounded-xl bg-sand-muted px-3 py-2 text-sm">
                  <span className="tabular-nums text-mist">{formatPtDateTime(item.createdAt)}</span> {item.body}
                </p>
              ))}
            </FormStack>
          </form>
        ) : null}
      </Sheet>
    </div>
  )
}
