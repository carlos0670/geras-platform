import { useEffect, useState } from 'react'
import { useServerFn } from '@tanstack/react-start'
import { Btn } from '../../../ui/Btn.tsx'
import { Field } from '../../../ui/Field.tsx'
import { Notice } from '../../../ui/Notice.tsx'
import { LoadingState } from '../../../ui/DataTable.tsx'
import { StatusBadge } from '../../../ui/StatusBadge.tsx'
import type { HandoverView, ShiftCode } from '../schemas.ts'
import { currentShift } from '../rules.ts'
import { readDraft, writeDraft } from './draft.ts'
import { formatPtDateTime } from './display-units.ts'
import { AreaField, SelectField } from '../../../ui/fields.tsx'
import { handoverLabel, handoverTone, shiftLabel } from './labels.ts'
import { approveHandoverFn, loadHandoverFn, prepareHandoverFn, saveHandoverFn } from './clinica-fns.ts'

type NoticeState = { tone: 'danger' | 'success'; text: string }

export function HandoverPanel({ staffId }: { staffId: string }) {
  const initial = currentShift(new Date())
  const load = useServerFn(loadHandoverFn)
  const prepare = useServerFn(prepareHandoverFn)
  const save = useServerFn(saveHandoverFn)
  const approve = useServerFn(approveHandoverFn)
  const [shiftDate, setShiftDate] = useState(initial.shiftDate)
  const [shiftCode, setShiftCode] = useState<ShiftCode>(initial.shiftCode)
  const [view, setView] = useState<HandoverView | null>(null)
  const [body, setBody] = useState('')
  const [notice, setNotice] = useState<NoticeState | null>(null)
  const [pending, setPending] = useState(false)
  const [loading, setLoading] = useState(true)

  const slot = `handover:${shiftDate}:${shiftCode}`

  useEffect(() => {
    let active = true
    setLoading(true)
    void load({ data: { shiftDate, shiftCode } }).then((result) => {
      if (!active) return
      setLoading(false)
      if (!result.ok) {
        setNotice({ tone: 'danger', text: result.message })
        return
      }
      setView(result.handover)
      if (result.handover.status === 'por_criar') {
        setBody(readDraft(staffId, `handover:${result.handover.shiftDate}:${result.handover.shiftCode}`) ?? '')
      } else {
        setBody(result.handover.body)
      }
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => {
      active = false
    }
  }, [load, shiftDate, shiftCode, staffId])

  function run(task: () => Promise<{ ok: true; handover: HandoverView } | { ok: false; message: string }>, success: string) {
    setPending(true)
    setNotice(null)
    void task()
      .then((result) => {
        if (!result.ok) {
          setNotice({ tone: 'danger', text: result.message })
          return
        }
        setView(result.handover)
        setBody(result.handover.body)
        writeDraft(staffId, slot, '')
        setNotice({ tone: 'success', text: success })
      })
      .catch(() => setNotice({ tone: 'danger', text: 'dados inválidos' }))
      .finally(() => setPending(false))
  }

  const locked = view?.status === 'aprovado'

  return (
    <div className="mt-6 flex flex-col gap-4">
      {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}
      {loading ? <LoadingState>A carregar passagem de turno…</LoadingState> : null}
      {!loading ? (
      <>
      <div className="flex flex-wrap items-end gap-4">
        <Field label="Data do turno" name="shiftDate" type="date" value={shiftDate} onChange={(event) => setShiftDate(event.target.value)} />
        <SelectField label="Turno" name="shiftCode" value={shiftCode} onChange={(event) => setShiftCode(event.target.value as ShiftCode)}>
          <option value="M">{shiftLabel('M')}</option>
          <option value="T">{shiftLabel('T')}</option>
          <option value="N">{shiftLabel('N')}</option>
        </SelectField>
        {view ? <StatusBadge tone={handoverTone(view.status)}>{handoverLabel(view.status)}</StatusBadge> : null}
      </div>
      {view?.approvedAt ? <p className="text-sm text-mist tabular-nums">Aprovado em {formatPtDateTime(view.approvedAt)}</p> : null}
      <AreaField
        label="Texto da passagem (ocorrências, medicação, alertas e pendentes)"
        name="handoverBody"
        rows={12}
        value={body}
        readOnly={locked}
        onChange={(event) => {
          setBody(event.target.value)
          if (!locked) writeDraft(staffId, slot, event.target.value)
        }}
      />
      <div className="flex flex-wrap gap-2">
        <Btn tone="neutral" disabled={pending || locked} onClick={() => run(() => prepare({ data: { shiftDate, shiftCode } }), 'Rascunho preparado a partir do turno.')}>
          Preparar a partir do turno
        </Btn>
        <Btn tone="neutral" disabled={pending || locked || !body.trim()} onClick={() => run(() => save({ data: { shiftDate, shiftCode, body } }), 'Rascunho guardado.')}>
          Guardar rascunho
        </Btn>
        <Btn disabled={pending || locked || !body.trim()} onClick={() => run(() => approve({ data: { shiftDate, shiftCode, body } }), 'Passagem aprovada.')}>
          Aprovar passagem
        </Btn>
      </div>
      </>
      ) : null}
    </div>
  )
}
