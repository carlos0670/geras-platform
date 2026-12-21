import { useEffect, useState, type ReactNode } from 'react'
import { useServerFn } from '@tanstack/react-start'
import { Btn } from '../../../ui/Btn.tsx'
import { DataTable } from '../../../ui/DataTable.tsx'
import { Field } from '../../../ui/Field.tsx'
import { Notice } from '../../../ui/Notice.tsx'
import { Sheet } from '../../../ui/Sheet.tsx'
import { StatusBadge, type StatusTone } from '../../../ui/StatusBadge.tsx'
import { SearchField } from '../../../ui/SearchField.tsx'
import type { Floor, FloorType, Room, RoomStatus, RoomType, Spaces } from '../schemas.ts'
import { loadSpacesFn, saveFloorFn, saveFloorTypeFn, saveRoomFn, saveRoomTypeFn } from './spaces-fns.ts'

const ROOM_STATUS_LABEL: Record<RoomStatus, string> = {
  disponivel: 'Disponível',
  ocupado: 'Ocupado',
  em_manutencao: 'Em manutenção',
  inativo: 'Inativo',
}

const ROOM_STATUS_TONE: Record<RoomStatus, StatusTone> = {
  disponivel: 'success',
  ocupado: 'brand',
  em_manutencao: 'warn',
  inativo: 'neutral',
}

type NoticeState = { tone: 'danger' | 'success' | 'warn'; text: string }

type Editor =
  | { kind: 'floorType'; id: string | null; name: string; allowsResidents: 'sim' | 'nao' }
  | { kind: 'floor'; id: string | null; floorTypeId: string; code: string; name: string; sortOrder: string }
  | { kind: 'roomType'; id: string | null; name: string; defaultCapacity: string }
  | {
      kind: 'room'
      id: string | null
      floorId: string
      roomTypeId: string
      code: string
      capacity: string
      status: RoomStatus
      notes: string
    }

function whole(value: string, digits: number): number | null {
  if (!new RegExp(`^\\d{1,${digits}}$`).test(value)) return null
  return Number(value)
}

function lodgingLabel(allows: boolean) {
  return allows ? 'Admite utentes' : 'Sem alojamento'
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

export function SpacesPanel() {
  const load = useServerFn(loadSpacesFn)
  const saveFloorType = useServerFn(saveFloorTypeFn)
  const saveFloor = useServerFn(saveFloorFn)
  const saveRoomType = useServerFn(saveRoomTypeFn)
  const saveRoom = useServerFn(saveRoomFn)
  const [spaces, setSpaces] = useState<Spaces | null>(null)
  const [notice, setNotice] = useState<NoticeState | null>(null)
  const [pending, setPending] = useState(false)
  const [editor, setEditor] = useState<Editor | null>(null)
  const [roomSearch, setRoomSearch] = useState('')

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
      setSpaces(result.spaces)
    })()
    return () => {
      cancelled = true
    }
  }, [load])

  function run(task: () => Promise<{ ok: true; spaces: Spaces } | { ok: false; message: string } | null>, saved: string) {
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
        setSpaces(result.spaces)
        setEditor(null)
        setNotice({ tone: 'success', text: saved })
      } catch {
        setNotice({ tone: 'danger', text: 'dados inválidos' })
      } finally {
        setPending(false)
      }
    })()
  }

  if (!spaces) {
    return notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : <p className="mt-6 text-mist">A carregar os espaços.</p>
  }

  const sheetTitle =
    editor?.kind === 'floorType'
      ? editor.id
        ? 'Editar tipo de piso'
        : 'Novo tipo de piso'
      : editor?.kind === 'floor'
        ? editor.id
          ? 'Editar piso'
          : 'Novo piso'
        : editor?.kind === 'roomType'
          ? editor.id
            ? 'Editar tipo de quarto'
            : 'Novo tipo de quarto'
          : editor?.kind === 'room'
            ? editor.id
              ? 'Editar quarto'
              : 'Novo quarto'
            : 'Espaço'

  return (
    <div className="mt-6 flex flex-col gap-8">
      {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}
      <p className="text-sm text-mist">Pisos sem alojamento nunca recebem utentes.</p>

      <section className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-lg">Tipos de piso</h3>
          <Btn
            type="button"
            disabled={pending}
            onClick={() => open({ kind: 'floorType', id: null, name: '', allowsResidents: 'sim' })}
          >
            Novo tipo
          </Btn>
        </div>
        <DataTable
          rows={spaces.floorTypes}
          columns={[
            { key: 'name', header: 'Nome', cell: (row: FloorType) => row.name },
            {
              key: 'lodging',
              header: 'Alojamento',
              cell: (row: FloorType) => (
                <StatusBadge tone={row.allowsResidents ? 'success' : 'neutral'}>{lodgingLabel(row.allowsResidents)}</StatusBadge>
              ),
            },
            {
              key: 'actions',
              header: 'Ações',
              cell: (row: FloorType) => (
                <Btn
                  type="button"
                  size="sm"
                  tone="neutral"
                  disabled={pending}
                  aria-label={`Editar ${row.name}`}
                  onClick={() =>
                    open({
                      kind: 'floorType',
                      id: row.id,
                      name: row.name,
                      allowsResidents: row.allowsResidents ? 'sim' : 'nao',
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
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-lg">Pisos</h3>
          <Btn
            type="button"
            disabled={pending}
            onClick={() =>
              open({
                kind: 'floor',
                id: null,
                floorTypeId: spaces.floorTypes[0]?.id ?? '',
                code: '',
                name: '',
                sortOrder: '0',
              })
            }
          >
            Novo piso
          </Btn>
        </div>
        <DataTable
          rows={spaces.floors}
          columns={[
            { key: 'code', header: 'Código', cell: (row: Floor) => row.code },
            { key: 'name', header: 'Nome', cell: (row: Floor) => row.name },
            { key: 'type', header: 'Tipo', cell: (row: Floor) => row.floorTypeName },
            { key: 'order', header: 'Ordem', align: 'right', numeric: true, cell: (row: Floor) => row.sortOrder },
            {
              key: 'lodging',
              header: 'Alojamento',
              cell: (row: Floor) => (
                <StatusBadge tone={row.allowsResidents ? 'success' : 'neutral'}>{lodgingLabel(row.allowsResidents)}</StatusBadge>
              ),
            },
            {
              key: 'actions',
              header: 'Ações',
              cell: (row: Floor) => (
                <Btn
                  type="button"
                  size="sm"
                  tone="neutral"
                  disabled={pending}
                  aria-label={`Editar ${row.code}`}
                  onClick={() =>
                    open({
                      kind: 'floor',
                      id: row.id,
                      floorTypeId: row.floorTypeId,
                      code: row.code,
                      name: row.name,
                      sortOrder: String(row.sortOrder),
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
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-lg">Tipos de quarto</h3>
          <Btn
            type="button"
            disabled={pending}
            onClick={() => open({ kind: 'roomType', id: null, name: '', defaultCapacity: '1' })}
          >
            Novo tipo
          </Btn>
        </div>
        <DataTable
          rows={spaces.roomTypes}
          columns={[
            { key: 'name', header: 'Nome', cell: (row: RoomType) => row.name },
            {
              key: 'capacity',
              header: 'Lotação padrão',
              align: 'right',
              numeric: true,
              cell: (row: RoomType) => row.defaultCapacity,
            },
            {
              key: 'actions',
              header: 'Ações',
              cell: (row: RoomType) => (
                <Btn
                  type="button"
                  size="sm"
                  tone="neutral"
                  disabled={pending}
                  aria-label={`Editar ${row.name}`}
                  onClick={() =>
                    open({
                      kind: 'roomType',
                      id: row.id,
                      name: row.name,
                      defaultCapacity: String(row.defaultCapacity),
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
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-lg">Quartos</h3>
          <Btn
            type="button"
            disabled={pending}
            onClick={() => {
              const floor = spaces.floors[0]
              const roomType = spaces.roomTypes[0]
              open({
                kind: 'room',
                id: null,
                floorId: floor?.id ?? '',
                roomTypeId: roomType?.id ?? '',
                code: '',
                capacity: floor && !floor.allowsResidents ? '0' : String(roomType?.defaultCapacity ?? 1),
                status: 'disponivel',
                notes: '',
              })
            }}
          >
            Novo quarto
          </Btn>
        </div>
        <SearchField value={roomSearch} onChange={setRoomSearch} placeholder="Pesquisar código, piso ou tipo de quarto" ariaLabel="Pesquisar quartos" />
        <DataTable
          rows={spaces.rooms.filter((room) => {
            const needle = roomSearch.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
            return !needle || `${room.code} ${room.floorCode} ${room.floorName} ${room.roomTypeName}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().includes(needle)
          })}
          loading={spaces === null}
          columns={[
            { key: 'code', header: 'Código', cell: (row: Room) => row.code },
            { key: 'floor', header: 'Piso', cell: (row: Room) => `${row.floorCode} · ${row.floorName}` },
            { key: 'type', header: 'Tipo', cell: (row: Room) => row.roomTypeName },
            { key: 'capacity', header: 'Lotação', align: 'right', numeric: true, cell: (row: Room) => row.capacity },
            {
              key: 'status',
              header: 'Estado',
              cell: (row: Room) => <StatusBadge tone={ROOM_STATUS_TONE[row.status]}>{ROOM_STATUS_LABEL[row.status]}</StatusBadge>,
            },
            {
              key: 'actions',
              header: 'Ações',
              cell: (row: Room) => (
                <Btn
                  type="button"
                  size="sm"
                  tone="neutral"
                  disabled={pending}
                  aria-label={`Editar ${row.code}`}
                  onClick={() =>
                    open({
                      kind: 'room',
                      id: row.id,
                      floorId: row.floorId,
                      roomTypeId: row.roomTypeId,
                      code: row.code,
                      capacity: String(row.capacity),
                      status: row.status,
                      notes: row.notes ?? '',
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

      <Sheet open={editor !== null} title={sheetTitle} side="right" onClose={() => setEditor(null)}>
        {notice?.tone === 'danger' ? (
          <div className="px-4 pb-2">
            <Notice tone="danger">{notice.text}</Notice>
          </div>
        ) : null}
        {editor?.kind === 'floorType' ? (
          <form
            className="flex flex-col gap-4 px-4 pb-6"
            onSubmit={(event) => {
              event.preventDefault()
              const current = editor
              run(
                () =>
                  saveFloorType({
                    data: {
                      id: current.id,
                      name: current.name,
                      allowsResidents: current.allowsResidents === 'sim',
                    },
                  }),
                'Tipo de piso guardado.',
              )
            }}
          >
            <Field label="Nome" name="floorTypeName" value={editor.name} onChange={(event) => open({ ...editor, name: event.target.value })} />
            <Choice
              label="Alojamento"
              name="allowsResidents"
              value={editor.allowsResidents}
              onChange={(value) => open({ ...editor, allowsResidents: value === 'nao' ? 'nao' : 'sim' })}
            >
              <option value="sim">Admite utentes</option>
              <option value="nao">Sem alojamento</option>
            </Choice>
            <Btn type="submit" disabled={pending}>
              Guardar tipo de piso
            </Btn>
          </form>
        ) : null}
        {editor?.kind === 'floor' ? (
          <form
            className="flex flex-col gap-4 px-4 pb-6"
            onSubmit={(event) => {
              event.preventDefault()
              const current = editor
              if (!current.floorTypeId) {
                setNotice({ tone: 'danger', text: 'Crie primeiro um tipo de piso.' })
                return
              }
              const sortOrder = whole(current.sortOrder, 4)
              if (sortOrder === null) {
                setNotice({ tone: 'danger', text: 'dados inválidos' })
                return
              }
              run(
                () =>
                  saveFloor({
                    data: {
                      id: current.id,
                      floorTypeId: current.floorTypeId,
                      code: current.code,
                      name: current.name,
                      sortOrder,
                    },
                  }),
                'Piso guardado.',
              )
            }}
          >
            {spaces.floorTypes.length === 0 ? <Notice tone="warn">Crie primeiro um tipo de piso.</Notice> : null}
            <Field label="Código" name="floorCode" value={editor.code} onChange={(event) => open({ ...editor, code: event.target.value })} />
            <Field label="Nome" name="floorName" value={editor.name} onChange={(event) => open({ ...editor, name: event.target.value })} />
            <Choice
              label="Tipo de piso"
              name="floorTypeId"
              value={editor.floorTypeId}
              onChange={(value) => open({ ...editor, floorTypeId: value })}
            >
              {spaces.floorTypes.map((type) => (
                <option key={type.id} value={type.id}>
                  {type.name}
                </option>
              ))}
            </Choice>
            <Field
              label="Ordem"
              name="sortOrder"
              inputMode="numeric"
              className="tabular-nums"
              value={editor.sortOrder}
              onChange={(event) => open({ ...editor, sortOrder: event.target.value })}
            />
            <Btn type="submit" disabled={pending || spaces.floorTypes.length === 0}>
              Guardar piso
            </Btn>
          </form>
        ) : null}
        {editor?.kind === 'roomType' ? (
          <form
            className="flex flex-col gap-4 px-4 pb-6"
            onSubmit={(event) => {
              event.preventDefault()
              const current = editor
              const defaultCapacity = whole(current.defaultCapacity, 2)
              if (defaultCapacity === null) {
                setNotice({ tone: 'danger', text: 'dados inválidos' })
                return
              }
              run(
                () => saveRoomType({ data: { id: current.id, name: current.name, defaultCapacity } }),
                'Tipo de quarto guardado.',
              )
            }}
          >
            <Field label="Nome" name="roomTypeName" value={editor.name} onChange={(event) => open({ ...editor, name: event.target.value })} />
            <Field
              label="Lotação padrão"
              name="defaultCapacity"
              inputMode="numeric"
              className="tabular-nums"
              value={editor.defaultCapacity}
              onChange={(event) => open({ ...editor, defaultCapacity: event.target.value })}
            />
            <Btn type="submit" disabled={pending}>
              Guardar tipo de quarto
            </Btn>
          </form>
        ) : null}
        {editor?.kind === 'room' ? (
          <RoomForm
            editor={editor}
            spaces={spaces}
            pending={pending}
            onChange={setEditor}
            onInvalid={(text) => setNotice({ tone: 'danger', text })}
            onSubmit={(data) => run(() => saveRoom({ data }), 'Quarto guardado.')}
          />
        ) : null}
      </Sheet>
    </div>
  )
}

function RoomForm({
  editor,
  spaces,
  pending,
  onChange,
  onInvalid,
  onSubmit,
}: {
  editor: Extract<Editor, { kind: 'room' }>
  spaces: Spaces
  pending: boolean
  onChange: (editor: Extract<Editor, { kind: 'room' }>) => void
  onInvalid: (text: string) => void
  onSubmit: (data: {
    id: string | null
    floorId: string
    roomTypeId: string
    code: string
    capacity: number
    status: RoomStatus
    notes: string
  }) => void
}) {
  const floor = spaces.floors.find((item) => item.id === editor.floorId)
  const blocked = floor ? !floor.allowsResidents : false
  const missing = spaces.floors.length === 0 || spaces.roomTypes.length === 0
  return (
    <form
      className="flex flex-col gap-4 px-4 pb-6"
      onSubmit={(event) => {
        event.preventDefault()
        if (!editor.floorId || !editor.roomTypeId) {
          onInvalid('Crie primeiro um piso e um tipo de quarto.')
          return
        }
        const capacity = blocked ? 0 : whole(editor.capacity, 2)
        if (capacity === null || (blocked && editor.status === 'ocupado')) {
          onInvalid('dados inválidos')
          return
        }
        onSubmit({
          id: editor.id,
          floorId: editor.floorId,
          roomTypeId: editor.roomTypeId,
          code: editor.code,
          capacity,
          status: editor.status,
          notes: editor.notes,
        })
      }}
    >
      {missing ? <Notice tone="warn">Crie primeiro um piso e um tipo de quarto.</Notice> : null}
      {blocked ? <Notice tone="warn">Este piso não admite alojamento de utentes. A lotação fica em zero.</Notice> : null}
      <Field label="Código" name="roomCode" value={editor.code} onChange={(event) => onChange({ ...editor, code: event.target.value })} />
      <Choice
        label="Piso"
        name="floorId"
        value={editor.floorId}
        onChange={(floorId) => {
          const next = spaces.floors.find((item) => item.id === floorId)
          const nextBlocked = next ? !next.allowsResidents : false
          onChange({
            ...editor,
            floorId,
            capacity: nextBlocked ? '0' : editor.capacity,
            status: nextBlocked && editor.status === 'ocupado' ? 'disponivel' : editor.status,
          })
        }}
      >
        {spaces.floors.map((item) => (
          <option key={item.id} value={item.id}>
            {item.code} · {item.name}
          </option>
        ))}
      </Choice>
      <Choice
        label="Tipo de quarto"
        name="roomTypeId"
        value={editor.roomTypeId}
        onChange={(roomTypeId) => {
          const next = spaces.roomTypes.find((item) => item.id === roomTypeId)
          onChange({
            ...editor,
            roomTypeId,
            capacity: editor.id || blocked ? editor.capacity : String(next?.defaultCapacity ?? editor.capacity),
          })
        }}
      >
        {spaces.roomTypes.map((item) => (
          <option key={item.id} value={item.id}>
            {item.name}
          </option>
        ))}
      </Choice>
      <Field
        label="Lotação"
        name="capacity"
        inputMode="numeric"
        className="tabular-nums"
        value={blocked ? '0' : editor.capacity}
        disabled={blocked}
        onChange={(event) => onChange({ ...editor, capacity: event.target.value })}
      />
      <Choice label="Estado" name="roomStatus" value={editor.status} onChange={(value) => onChange({ ...editor, status: value as RoomStatus })}>
        <option value="disponivel">Disponível</option>
        {blocked ? null : <option value="ocupado">Ocupado</option>}
        <option value="em_manutencao">Em manutenção</option>
        <option value="inativo">Inativo</option>
      </Choice>
      <Field label="Notas" name="notes" value={editor.notes} onChange={(event) => onChange({ ...editor, notes: event.target.value })} />
      <Btn type="submit" disabled={pending || missing}>
        Guardar quarto
      </Btn>
    </form>
  )
}
