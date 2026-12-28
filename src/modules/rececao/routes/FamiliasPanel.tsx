import { useEffect, useState } from 'react'
import { useServerFn } from '@tanstack/react-start'
import { Btn } from '../../../ui/Btn.tsx'
import { DataTable, type DataTableColumn } from '../../../ui/DataTable.tsx'
import { Notice } from '../../../ui/Notice.tsx'
import { Sheet } from '../../../ui/Sheet.tsx'
import type { FamilyBoard, FamilyThread, MessageChannel } from '../schemas.ts'
import { formatPtDateTime } from './display-units.ts'
import { AreaField, FormStack, SelectField } from '../../../ui/fields.tsx'
import { channelLabel, directionLabel, presenceLabel } from './labels.ts'
import { loadFamiliesFn, sendFamilyMessageFn } from './rececao-fns.ts'

type NoticeState = { tone: 'danger' | 'success'; text: string }

function reportBody(family: FamilyThread, note: string): string {
  const base = `Relatório de ${family.residentName}: o utente está ${presenceLabel(family.residentStatus).toLowerCase()}.`
  const extra = note.trim()
  return extra ? `${base} ${extra}` : base
}

export function FamiliasPanel() {
  const load = useServerFn(loadFamiliesFn)
  const send = useServerFn(sendFamilyMessageFn)
  const [board, setBoard] = useState<FamilyBoard | null>(null)
  const [notice, setNotice] = useState<NoticeState | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [sent, setSent] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [channel, setChannel] = useState<MessageChannel>('canal')
  const [body, setBody] = useState('')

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

  const selected = board?.families.find((family) => family.id === selectedId) ?? null

  function openFamily(family: FamilyThread) {
    setSelectedId(family.id)
    setChannel(family.phone ? 'canal' : 'canal')
    setBody('')
    setFormError(null)
    setSent(null)
  }

  function submit(purpose: 'mensagem' | 'relatorio') {
    if (!selected) return
    const text = purpose === 'relatorio' ? reportBody(selected, body) : body.trim()
    if (!text) {
      setFormError('escreva a mensagem')
      return
    }
    if (channel === 'whatsapp' && !selected.phone) {
      setFormError('o familiar não tem telefone')
      return
    }
    setPending(true)
    setFormError(null)
    void send({ data: { familyId: selected.id, channel, purpose, body: text } })
      .then((result) => {
        if (!result.ok) {
          setFormError(result.message)
          return
        }
        setBoard(result.board)
        setBody('')
        setSent(purpose === 'relatorio' ? 'Relatório enviado.' : 'Mensagem enviada.')
      })
      .finally(() => setPending(false))
  }

  const columns: Array<DataTableColumn<FamilyThread>> = [
    { key: 'utente', header: 'Utente', cell: (row) => row.residentName },
    { key: 'familiar', header: 'Familiar', cell: (row) => row.name },
    { key: 'relacao', header: 'Relação', cell: (row) => row.relation },
    { key: 'telefone', header: 'Telefone', numeric: true, cell: (row) => row.phone ?? '—' },
    { key: 'estado', header: 'Estado', cell: (row) => presenceLabel(row.residentStatus) },
    {
      key: 'acoes',
      header: '',
      cell: (row) => (
        <Btn size="sm" tone="neutral" onClick={() => openFamily(row)}>
          Canal
        </Btn>
      ),
    },
  ]

  const messageColumns: Array<DataTableColumn<FamilyThread['messages'][number]>> = [
    { key: 'quando', header: 'Quando', numeric: true, cell: (row) => <span className="whitespace-nowrap">{formatPtDateTime(row.createdAt)}</span> },
    { key: 'sentido', header: 'Sentido', cell: (row) => directionLabel(row.direction) },
    { key: 'canal', header: 'Canal', cell: (row) => channelLabel(row.channel) },
    { key: 'texto', header: 'Mensagem', cell: (row) => row.body },
  ]

  return (
    <div className="mt-6 flex flex-col gap-4">
      {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}
      <p className="text-sm text-mist">Mensagens e relatórios para os familiares dos utentes.</p>
      {board ? <DataTable columns={columns} rows={board.families} /> : <p className="text-mist">A carregar as famílias.</p>}
      <Sheet open={selected !== null} title={selected ? selected.name : 'Canal'} side="right" onClose={() => setSelectedId(null)}>
        {selected ? (
          <FormStack>
            <p className="text-sm text-mist">
              {selected.relation} de {selected.residentName}
              {selected.phone ? ` · ${selected.phone}` : ' · sem telefone'}
            </p>
            <DataTable columns={messageColumns} rows={selected.messages} density="compact" />
            {formError ? <Notice>{formError}</Notice> : null}
            {sent ? <Notice tone="success">{sent}</Notice> : null}
            <SelectField label="Canal" value={channel} onChange={(event) => setChannel(event.target.value as MessageChannel)}>
              <option value="canal">Canal</option>
              <option value="whatsapp" disabled={!selected.phone}>
                WhatsApp
              </option>
            </SelectField>
            <AreaField label="Mensagem" value={body} onChange={(event) => setBody(event.target.value)} maxLength={1000} rows={4} />
            <div className="flex flex-wrap gap-2">
              <Btn disabled={pending} onClick={() => submit('mensagem')}>
                Enviar mensagem
              </Btn>
              <Btn tone="neutral" disabled={pending} onClick={() => submit('relatorio')}>
                Enviar relatório
              </Btn>
            </div>
          </FormStack>
        ) : null}
      </Sheet>
    </div>
  )
}
