import { useEffect, useState } from 'react'
import { useServerFn } from '@tanstack/react-start'
import { Btn } from '../../../ui/Btn.tsx'
import { DataTable, type DataTableColumn } from '../../../ui/DataTable.tsx'
import { Field } from '../../../ui/Field.tsx'
import { Notice } from '../../../ui/Notice.tsx'
import { Sheet } from '../../../ui/Sheet.tsx'
import { StatusBadge } from '../../../ui/StatusBadge.tsx'
import { SearchField } from '../../../ui/SearchField.tsx'
import type { EquipmentBoard, EquipmentLine, EquipmentStatus } from '../schemas.ts'
import { FormStack, SelectField } from '../../../ui/fields.tsx'
import { equipmentStatusLabel, equipmentStatusTone } from './labels.ts'
import { loadEquipmentFn, saveEquipmentFn } from './estrutura-fns.ts'

type NoticeState = { tone: 'danger' | 'success'; text: string }

const STATUSES: EquipmentStatus[] = ['operacional', 'avariado', 'em_manutencao', 'desativado']

export function EquipamentosPanel() {
  const load = useServerFn(loadEquipmentFn)
  const save = useServerFn(saveEquipmentFn)
  const [board, setBoard] = useState<EquipmentBoard | null>(null)
  const [notice, setNotice] = useState<NoticeState | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [open, setOpen] = useState(false)
  const [id, setId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [serialNo, setSerialNo] = useState('')
  const [status, setStatus] = useState<EquipmentStatus>('operacional')
  const [floorId, setFloorId] = useState('')
  const [roomId, setRoomId] = useState('')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<'' | EquipmentStatus>('')
  const [floorFilter, setFloorFilter] = useState('')

  useEffect(() => {
    let active = true
    void load().then((result) => {
      if (!active) return
      if (!result.ok) setNotice({ tone: 'danger', text: result.message })
      else setBoard(result.board)
    })
    return () => {
      active = false
    }
  }, [load])

  function begin(row: EquipmentLine | null) {
    setFormError(null)
    setId(row?.id ?? null)
    setName(row?.name ?? '')
    setSerialNo(row?.serialNo ?? '')
    setStatus(row?.status ?? 'operacional')
    setFloorId(row?.floorId ?? '')
    setRoomId(row?.roomId ?? '')
    setOpen(true)
  }

  const rooms = (board?.rooms ?? []).filter((room) => !floorId || room.floorId === floorId)

  const columns: Array<DataTableColumn<EquipmentLine>> = [
    { key: 'nome', header: 'Equipamento', cell: (row) => row.name },
    { key: 'serie', header: 'Número de série', cell: (row) => row.serialNo ?? '—' },
    { key: 'local', header: 'Local', cell: (row) => row.place },
    {
      key: 'estado',
      header: 'Estado',
      cell: (row) => <StatusBadge tone={equipmentStatusTone(row.status)}>{equipmentStatusLabel(row.status)}</StatusBadge>,
    },
    { key: 'atencao', header: 'Atenção', cell: (row) => row.status === 'avariado' ? <StatusBadge tone="danger">Avariado — tratar</StatusBadge> : row.status === 'em_manutencao' ? <StatusBadge tone="warn">Em manutenção</StatusBadge> : '—' },
    {
      key: 'acao',
      header: '',
      align: 'right',
      cell: (row) => (
        <Btn size="sm" tone="ghost" type="button" onClick={() => begin(row)}>
          Editar
        </Btn>
      ),
    },
  ]

  function submit() {
    if (!name.trim()) {
      setFormError('Indique o nome.')
      return
    }
    setPending(true)
    void save({
      data: {
        id,
        name,
        serialNo,
        status,
        floorId: floorId || null,
        roomId: roomId || null,
      },
    })
      .then((result) => {
        if (!result.ok) {
          setFormError(result.message)
          return
        }
        setBoard(result.board)
        setOpen(false)
        setNotice({ tone: 'success', text: 'Equipamento gravado.' })
      })
      .finally(() => setPending(false))
  }

  const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const needle = normalize(search)
  const attentionCount = (board?.items ?? []).filter((item) => item.status === 'avariado' || item.status === 'em_manutencao').length
  const filteredItems = [...(board?.items ?? [])].sort((a, b) => ({ avariado: 0, em_manutencao: 1, operacional: 2, desativado: 3 }[a.status] - { avariado: 0, em_manutencao: 1, operacional: 2, desativado: 3 }[b.status]) || a.name.localeCompare(b.name)).filter((item) => {
    if (statusFilter && item.status !== statusFilter) return false
    if (floorFilter && item.floorId !== floorFilter) return false
    if (needle && !normalize(`${item.name} ${item.serialNo ?? ''} ${item.place}`).includes(needle)) return false
    return true
  })

  return (
    <div className="flex flex-col gap-4">
      {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}
      <div>
        <Btn type="button" onClick={() => begin(null)}>
          Novo equipamento
        </Btn>
      </div>
      <p className="text-sm text-mist"><strong className="text-ink tabular-nums">{attentionCount}</strong> equipamentos avariados ou em manutenção aparecem primeiro. Não há data de próxima manutenção registada, por isso não se inventa um vencimento.</p>
      <div className="grid gap-3 md:grid-cols-3">
        <SearchField value={search} onChange={setSearch} placeholder="Pesquisar nome, série ou local" ariaLabel="Pesquisar equipamentos" />
        <SelectField label="Estado" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as '' | EquipmentStatus)}>
          <option value="">Todos os estados</option>
          {STATUSES.map((item) => <option key={item} value={item}>{equipmentStatusLabel(item)}</option>)}
        </SelectField>
        <SelectField label="Piso" value={floorFilter} onChange={(event) => setFloorFilter(event.target.value)}>
          <option value="">Todos os pisos</option>
          {(board?.floors ?? []).map((floor) => <option key={floor.id} value={floor.id}>{floor.label}</option>)}
        </SelectField>
      </div>
      <DataTable
        columns={columns}
        rows={filteredItems}
        loading={board === null}
        emptyMessage="Sem equipamentos para este filtro."
      />
      <Sheet open={open} title={id ? 'Editar equipamento' : 'Novo equipamento'} side="right" onClose={() => setOpen(false)}>
        <FormStack>
          {formError ? <Notice>{formError}</Notice> : null}
          <Field label="Nome" value={name} onChange={(event) => setName(event.target.value)} />
          <Field label="Número de série" value={serialNo} onChange={(event) => setSerialNo(event.target.value)} />
          <SelectField label="Estado" value={status} onChange={(event) => setStatus(event.target.value as EquipmentStatus)}>
            {STATUSES.map((item) => (
              <option key={item} value={item}>
                {equipmentStatusLabel(item)}
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Piso"
            value={floorId}
            onChange={(event) => {
              setFloorId(event.target.value)
              setRoomId('')
            }}
          >
            <option value="">Sem piso</option>
            {(board?.floors ?? []).map((floor) => (
              <option key={floor.id} value={floor.id}>
                {floor.label}
              </option>
            ))}
          </SelectField>
          <SelectField label="Quarto" value={roomId} onChange={(event) => setRoomId(event.target.value)}>
            <option value="">Sem quarto</option>
            {rooms.map((room) => (
              <option key={room.id} value={room.id}>
                {room.label}
              </option>
            ))}
          </SelectField>
          <Btn type="button" disabled={pending} onClick={submit}>
            Gravar
          </Btn>
        </FormStack>
      </Sheet>
    </div>
  )
}
