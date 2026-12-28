import { useCallback, useEffect, useRef, useState } from 'react'
import { useServerFn } from '@tanstack/react-start'
import { Link } from '@tanstack/react-router'
import { ClipboardPlus, Wrench } from 'lucide-react'
import type { CareKind } from '../../clinica/schemas.ts'
import { careKinds } from '../../clinica/schemas.ts'
import type { OrderPriority } from '../../estrutura/schemas.ts'
import { orderPriorities } from '../../estrutura/schemas.ts'
import { Btn } from '../../../ui/Btn.tsx'
import { Field } from '../../../ui/Field.tsx'
import { Notice } from '../../../ui/Notice.tsx'
import { SearchableSelect } from '../../../ui/SearchableSelect.tsx'
import { celsiusToTenths } from './display-units.ts'
import { AreaField, FormStack, SelectField } from './fields.tsx'
import { CARE_KIND_LABEL, PRIORITY_LABEL } from './labels.ts'
import { enqueueCare, listPendingCare, removePendingCare, type PendingCare } from './offline-queue.ts'
import { loadFieldFn, recordCareFn, reportFaultFn } from './pda-fns.ts'
import type { FieldBoard } from '../schemas.ts'

type Tab = 'cuidado' | 'avaria'

export function PdaPage({ canReturnToPanel = false }: { canReturnToPanel?: boolean }) {
  const load = useServerFn(loadFieldFn)
  const record = useServerFn(recordCareFn)
  const report = useServerFn(reportFaultFn)
  const [board, setBoard] = useState<FieldBoard | null>(null)
  const [tab, setTab] = useState<Tab>('cuidado')
  const [residentId, setResidentId] = useState('')
  const [kind, setKind] = useState<CareKind>('ocorrencia')
  const [summary, setSummary] = useState('')
  const [temperature, setTemperature] = useState('')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [priority, setPriority] = useState<OrderPriority>('normal')
  const [floorId, setFloorId] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const [noticeTone, setNoticeTone] = useState<'success' | 'warn' | 'danger'>('success')
  const [pending, setPending] = useState(false)
  const [lastCare, setLastCare] = useState<PendingCare | null>(null)
  const [queuedCount, setQueuedCount] = useState(0)
  const noticeRef = useRef<HTMLDivElement>(null)
  const syncingRef = useRef(false)

  useEffect(() => {
    if (!notice) return
    noticeRef.current?.scrollIntoView({ block: 'start' })
  }, [notice, noticeTone])

  const refreshQueueCount = useCallback(async () => {
    try {
      const queued = await listPendingCare()
      setQueuedCount(queued.length)
      return queued
    } catch {
      return []
    }
  }, [])

  const sendCare = useCallback(
    async (item: PendingCare, repeat: boolean): Promise<boolean> => {
      setPending(true)
      setNotice(null)
      try {
        await enqueueCare(item)
      } catch {
        // A fila local é um apoio. O envio segue mesmo assim.
      }
      try {
        const result = await record({
          data: {
            residentId: item.residentId,
            kind: item.kind as CareKind,
            summary: item.summary,
            clientEventUuid: item.clientEventUuid,
            occurredAt: item.occurredAt,
            tempTenths: item.tempTenths,
          },
        })
        if (!result.ok) {
          setNoticeTone('danger')
          setNotice(result.message)
          try {
            await removePendingCare(item.clientEventUuid)
          } catch {
            // Mantém a fila coerente sem travar o utilizador.
          }
          await refreshQueueCount()
          return false
        }
        try {
          await removePendingCare(item.clientEventUuid)
        } catch {
          // O servidor já deduplica pelo identificador do registo.
        }
        await refreshQueueCount()
        setLastCare(item)
        setNoticeTone(result.duplicate ? 'warn' : 'success')
        if (result.duplicate) {
          setNotice('Este registo já estava guardado.')
          return true
        }
        setNotice(result.alertOpened ? 'Registo guardado. Foi aberto um alerta.' : 'Registo guardado.')
        if (!repeat) {
          setSummary('')
          setTemperature('')
        }
        return true
      } catch {
        await refreshQueueCount()
        setLastCare(item)
        setNoticeTone('warn')
        setNotice('Sem ligação: cuidado guardado na fila local. Será enviado automaticamente quando a rede voltar.')
        if (!repeat) {
          setSummary('')
          setTemperature('')
        }
        return false
      } finally {
        setPending(false)
      }
    },
    [record, refreshQueueCount],
  )

  const syncQueuedCare = useCallback(async () => {
    if (syncingRef.current) return
    syncingRef.current = true
    try {
      const queued = await refreshQueueCount()
      for (const item of queued) {
        const sent = await sendCare(item, true)
        if (!sent) break
      }
    } finally {
      syncingRef.current = false
    }
  }, [refreshQueueCount, sendCare])

  useEffect(() => {
    let active = true
    void load()
      .then(async (result) => {
        if (!active) return
        if (!result.ok) {
          setNoticeTone('danger')
          setNotice(result.message)
          return
        }
        setBoard(result.board)
        const resident = result.board.residents[0]
        if (resident) setResidentId(resident.id)
        const floor = result.board.floors[0]
        if (floor) setFloorId(floor.id)
        await syncQueuedCare()
      })
      .catch(() => {
        if (!active) return
        void refreshQueueCount()
        setNoticeTone('warn')
        setNotice('Sem ligação ao servidor. Os cuidados continuam a ser guardados na fila local.')
      })
    return () => {
      active = false
    }
    // O envio da fila corre uma vez ao abrir o ecrã.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load])

  useEffect(() => {
    const handleOnline = () => {
      void syncQueuedCare()
    }
    window.addEventListener('online', handleOnline)
    return () => window.removeEventListener('online', handleOnline)
  }, [syncQueuedCare])

  async function submitCare() {
    if (!residentId || summary.trim().length === 0) return
    const tenths = temperature.trim() ? celsiusToTenths(temperature) : null
    if (temperature.trim() && tenths === null) {
      setNoticeTone('danger')
      setNotice('Indique a temperatura em graus, por exemplo 37,2.')
      return
    }
    const item: PendingCare = {
      clientEventUuid: crypto.randomUUID(),
      residentId,
      kind,
      summary: summary.trim(),
      occurredAt: new Date().toISOString(),
      tempTenths: tenths,
    }
    await sendCare(item, false)
  }

  async function submitFault() {
    if (!floorId || title.trim().length === 0) return
    setPending(true)
    setNotice(null)
    try {
      const result = await report({
        data: {
          title: title.trim(),
          description: description.trim(),
          priority,
          floorId,
          roomId: null,
          equipmentId: null,
        },
      })
      if (!result.ok) {
        setNoticeTone('danger')
        setNotice(result.message)
        return
      }
      setTitle('')
      setDescription('')
      setNoticeTone('success')
      setNotice('Avaria registada.')
    } catch {
      setNoticeTone('danger')
      setNotice('Sem ligação ao servidor. Tente novamente.')
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-5">
      <div className="flex items-center gap-2">
        <ClipboardPlus className="size-5 text-pine" aria-hidden="true" />
        <h1 className="text-2xl">Modo PDA</h1>
        {canReturnToPanel ? (
          <Link to="/visao-geral" className="ml-2 text-sm text-pine underline-offset-2 hover:underline">
            Voltar ao painel
          </Link>
        ) : null}
      </div>
      {notice ? (
        <div ref={noticeRef} className="scroll-mt-20">
          <Notice tone={noticeTone}>{notice}</Notice>
        </div>
      ) : null}
      {queuedCount > 0 ? (
        <Notice tone="warn">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="tabular-nums">
              {queuedCount === 1
                ? '1 cuidado em fila local à espera de envio.'
                : `${queuedCount} cuidados em fila local à espera de envio.`}
            </span>
            <Btn size="sm" tone="neutral" disabled={pending} onClick={() => void syncQueuedCare()}>
              Tentar sincronizar
            </Btn>
          </div>
        </Notice>
      ) : null}
      <div role="tablist" aria-label="Modo PDA" className="flex gap-1 overflow-x-auto rounded-full bg-sand-muted p-1">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'cuidado'}
          className={`min-h-12 flex-1 cursor-pointer rounded-full px-4 whitespace-nowrap text-sm font-medium ${tab === 'cuidado' ? 'bg-sand text-pine shadow-sm ring-1 ring-line' : 'text-mist hover:text-ink'}`}
          onClick={() => setTab('cuidado')}
        >
          Cuidado
        </button>
        {board?.canReportFault ? (
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'avaria'}
            className={`min-h-12 flex-1 cursor-pointer rounded-full px-4 whitespace-nowrap text-sm font-medium ${tab === 'avaria' ? 'bg-sand text-pine shadow-sm ring-1 ring-line' : 'text-mist hover:text-ink'}`}
            onClick={() => setTab('avaria')}
          >
            Avaria
          </button>
        ) : null}
      </div>
      {tab === 'cuidado' ? (
        <section className="rounded-xl border border-line bg-sand p-4 sm:p-6">
          <h2 className="text-xl">Registar cuidado</h2>
          <FormStack>
            <SearchableSelect
              size="lg"
              label="Utente"
              value={residentId}
              onChange={setResidentId}
              placeholder="Escolher utente"
              emptyLabel="Nenhum utente encontrado."
              options={(board?.residents ?? []).map((resident) => ({
                value: resident.id,
                label: `${resident.fullName}${resident.roomLabel ? ` · ${resident.roomLabel}` : ''}`,
                keywords: `${resident.fullName} ${resident.roomLabel}`,
              }))}
            />
            <SelectField label="Tipo" value={kind} onChange={(event) => setKind(event.target.value as CareKind)}>
              {careKinds.map((item) => (
                <option key={item} value={item}>
                  {CARE_KIND_LABEL[item]}
                </option>
              ))}
            </SelectField>
            <AreaField label="Relato" value={summary} onChange={(event) => setSummary(event.target.value)} />
            <Field
              label="Temperatura (°C)"
              hint="Graus Celsius, por exemplo 37,2"
              inputMode="decimal"
              value={temperature}
              onChange={(event) => setTemperature(event.target.value)}
            />
            <Btn className="min-h-16 w-full" disabled={pending || !residentId || summary.trim().length === 0} onClick={() => void submitCare()}>
              <ClipboardPlus className="size-8" />
              Registar cuidado
            </Btn>
            {pending ? <p className="text-sm text-mist">A enviar…</p> : !residentId ? <p className="text-sm font-medium text-warn">Falta escolher o utente para registar.</p> : summary.trim().length === 0 ? <p className="text-sm font-medium text-warn">Falta escrever o relato para registar.</p> : null}
            {lastCare ? (
              <Btn tone="neutral" className="min-h-16" disabled={pending} onClick={() => void sendCare(lastCare, true)}>
                Enviar o mesmo registo outra vez
              </Btn>
            ) : null}
          </FormStack>
        </section>
      ) : (
        <section className="rounded-xl border border-line bg-sand p-4 sm:p-6">
          <div className="mb-4 flex items-center gap-2">
            <Wrench className="size-5 text-pine" aria-hidden="true" />
            <h2 className="text-xl">Registar avaria</h2>
          </div>
          {(board?.floors.length ?? 0) === 0 ? (
            <Notice tone="warn">Ainda não há pisos para associar a avaria.</Notice>
          ) : (
            <FormStack>
              <Field label="Título" value={title} onChange={(event) => setTitle(event.target.value)} />
              <AreaField label="Descrição" value={description} onChange={(event) => setDescription(event.target.value)} />
              <SelectField label="Prioridade" value={priority} onChange={(event) => setPriority(event.target.value as OrderPriority)}>
                {orderPriorities.map((item) => (
                  <option key={item} value={item}>
                    {PRIORITY_LABEL[item]}
                  </option>
                ))}
              </SelectField>
              <SelectField label="Piso" value={floorId} onChange={(event) => setFloorId(event.target.value)}>
                {(board?.floors ?? []).map((floor) => (
                  <option key={floor.label} value={floor.id}>
                    {floor.label}
                  </option>
                ))}
              </SelectField>
              <Btn className="min-h-16 w-full" disabled={pending || title.trim().length === 0 || !floorId} onClick={() => void submitFault()}>
                Registar avaria
              </Btn>
              {pending ? <p className="text-sm text-mist">A enviar…</p> : title.trim().length === 0 ? <p className="text-sm font-medium text-warn">Falta o título da avaria para registar.</p> : !floorId ? <p className="text-sm font-medium text-warn">Falta escolher o piso para registar.</p> : null}
            </FormStack>
          )}
        </section>
      )}
    </div>
  )
}
