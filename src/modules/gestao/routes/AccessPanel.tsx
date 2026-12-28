import { useEffect, useState, type ReactNode } from 'react'
import { useServerFn } from '@tanstack/react-start'
import { PERMISSIONS, type Permission } from '../../../core/rbac/permissions.ts'
import { formatPtDateTime } from './display-units.ts'
import { isProfilePermission, permissionLabel } from './permission-labels.ts'
import { Btn } from '../../../ui/Btn.tsx'
import { DataTable, type DataTableColumn } from '../../../ui/DataTable.tsx'
import { Field } from '../../../ui/Field.tsx'
import { Notice } from '../../../ui/Notice.tsx'
import { Sheet } from '../../../ui/Sheet.tsx'
import { StatusBadge } from '../../../ui/StatusBadge.tsx'
import { SearchField } from '../../../ui/SearchField.tsx'
import type {
  AccessRole,
  AuditEntry,
  DeviceKind,
  DeviceStatus,
  IntegrationCategory,
  IntegrationEnvironment,
  IntegrationSlot,
  KioskDevice,
} from '../schemas.ts'
import {
  loadAccessProfilesFn,
  loadAuditTrailFn,
  loadDevicesFn,
  loadIntegrationsFn,
  registerDeviceFn,
  removeAccessProfileFn,
  saveAccessProfileFn,
  saveIntegrationFn,
  setDeviceStatusFn,
} from './access-fns.ts'

type NoticeState = { tone: 'danger' | 'success' | 'warn'; text: string }

type RoleEditor = {
  id: string | null
  code: string
  name: string
  system: boolean
  selected: string[]
}

type IntegrationEditor = {
  category: IntegrationCategory
  provider: string
  environment: IntegrationEnvironment
  enabled: boolean
  reference: string
  secret: string
  secretsHint: string | null
  configPublic: Record<string, string>
}

const GROUPS: { title: string; match: (permission: string) => boolean }[] = [
  { title: 'Visão geral', match: (permission) => permission.startsWith('dashboard.') },
  { title: 'Utentes e clínica', match: (permission) => permission.startsWith('clinica.') },
  { title: 'PDA', match: (permission) => permission.startsWith('pda.') },
  { title: 'Receção', match: (permission) => permission.startsWith('rececao.') },
  { title: 'Instalações', match: (permission) => permission.startsWith('estrutura.') || permission.startsWith('maintenance.') },
  { title: 'Equipa e RH', match: (permission) => permission.startsWith('rh.') },
  { title: 'Financeiro', match: (permission) => permission.startsWith('financeiro.') },
  { title: 'Tickets e coordenação', match: (permission) => permission.startsWith('tickets.') },
  { title: 'Configuração', match: (permission) => permission.startsWith('config.') },
]

const PROVIDERS = ['manual', 'ifthenpay', 'eupago', 'stripe', 'internal_fiscal', 'meta_whatsapp']

const CATEGORY_LABEL: Record<IntegrationCategory, string> = {
  payment_gateway: 'Pagamentos',
  fiscal: 'Fiscal',
  whatsapp: 'WhatsApp',
}

function maskedKey(hint: string | null): string {
  if (!hint) return 'Sem chave'
  return `••••${hint}`
}

function roleBadge(role: AccessRole) {
  if (role.code === 'admin') return <StatusBadge tone="brand">Admin</StatusBadge>
  if (role.system) return <StatusBadge tone="neutral">Sistema</StatusBadge>
  return <StatusBadge tone="success">Personalizado</StatusBadge>
}

function deviceBadge(status: DeviceStatus) {
  if (status === 'authorized') return <StatusBadge tone="success">Autorizado</StatusBadge>
  if (status === 'pending') return <StatusBadge tone="warn">Pendente</StatusBadge>
  if (status === 'refused') return <StatusBadge tone="danger">Recusado</StatusBadge>
  return <StatusBadge tone="neutral">Revogado</StatusBadge>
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

function editorFromRole(role: AccessRole): RoleEditor {
  return {
    id: role.id,
    code: role.code,
    name: role.name,
    system: role.system,
    selected: role.permissions.filter(isProfilePermission),
  }
}

function editorFromIntegration(slot: IntegrationSlot): IntegrationEditor {
  return {
    category: slot.category,
    provider: slot.provider ?? 'manual',
    environment: slot.environment,
    enabled: slot.enabled,
    reference: slot.configPublic.reference ?? '',
    secret: '',
    secretsHint: slot.secretsHint,
    configPublic: slot.configPublic,
  }
}

const AUDIT_ACTION_LABEL: Record<string, string> = {
  'timesheet.reopen': 'Folha de presenças reaberta',
  'accounting_close.close': 'Fecho de contabilidade fechado',
  'accounting_close.reopen': 'Fecho de contabilidade reaberto',
  'accounting_close.export': 'Fecho de contabilidade exportado',
  'accounting_close.pay': 'Recebimento em fecho de contabilidade',
  'alert.resolve': 'Alerta resolvido',
  'absence.confirm_bulk': 'Falta confirmada em massa',
}
const AUDIT_ENTITY_LABEL: Record<string, string> = {
  timesheet_closing: 'Fecho de presenças',
  accounting_closing: 'Fecho de contabilidade',
  alert: 'Alerta',
  absence: 'Ausência',
  kiosk_device: 'Aparelho',
  role: 'Perfil',
  facility: 'Lar',
}
function auditActionLabel(action: string): string { return AUDIT_ACTION_LABEL[action] ?? action.replaceAll('_', ' ').replaceAll('.', ' · ') }
function auditEntityLabel(entity: string): string { return AUDIT_ENTITY_LABEL[entity] ?? entity.replaceAll('_', ' ') }

export function AccessPanel({ permissions }: { permissions: readonly Permission[] }) {
  const canRbac = permissions.includes('config.rbac.manage')
  const canDevices = permissions.includes('config.devices.manage')
  const canIntegrations = permissions.includes('config.integrations.manage')
  const canAudit = permissions.includes('config.audit.view')
  const loadProfiles = useServerFn(loadAccessProfilesFn)
  const saveProfile = useServerFn(saveAccessProfileFn)
  const removeProfile = useServerFn(removeAccessProfileFn)
  const loadDevices = useServerFn(loadDevicesFn)
  const register = useServerFn(registerDeviceFn)
  const setStatus = useServerFn(setDeviceStatusFn)
  const loadIntegrations = useServerFn(loadIntegrationsFn)
  const saveIntegration = useServerFn(saveIntegrationFn)
  const loadAudit = useServerFn(loadAuditTrailFn)
  const [roles, setRoles] = useState<AccessRole[]>([])
  const [devices, setDevices] = useState<KioskDevice[]>([])
  const [integrations, setIntegrations] = useState<IntegrationSlot[]>([])
  const [entries, setEntries] = useState<AuditEntry[]>([])
  const [roleNotice, setRoleNotice] = useState<NoticeState | null>(null)
  const [roleSheetNotice, setRoleSheetNotice] = useState<NoticeState | null>(null)
  const [deviceNotice, setDeviceNotice] = useState<NoticeState | null>(null)
  const [integrationNotice, setIntegrationNotice] = useState<NoticeState | null>(null)
  const [auditNotice, setAuditNotice] = useState<NoticeState | null>(null)
  const [pairingToken, setPairingToken] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [roleEditor, setRoleEditor] = useState<RoleEditor | null>(null)
  const [deviceOpen, setDeviceOpen] = useState(false)
  const [deviceLabel, setDeviceLabel] = useState('')
  const [deviceKind, setDeviceKind] = useState<DeviceKind>('pda')
  const [integrationEditor, setIntegrationEditor] = useState<IntegrationEditor | null>(null)
  type AccessTab = 'perfis' | 'aparelhos' | 'integracoes' | 'auditoria'
  const [activeTab, setActiveTab] = useState<AccessTab>(
    canRbac ? 'perfis' : canDevices ? 'aparelhos' : canIntegrations ? 'integracoes' : 'auditoria',
  )
  const [auditSearch, setAuditSearch] = useState('')
  const [auditDate, setAuditDate] = useState('')
  const [loadingAudit, setLoadingAudit] = useState(true)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      if (canRbac) {
        const result = await loadProfiles()
        if (cancelled) return
        if (!result.ok) setRoleNotice({ tone: 'danger', text: result.message })
        else setRoles(result.profiles.roles)
      }
      if (canDevices) {
        const result = await loadDevices()
        if (cancelled) return
        if (!result.ok) setDeviceNotice({ tone: 'danger', text: result.message })
        else setDevices(result.devices.devices)
      }
      if (canIntegrations) {
        const result = await loadIntegrations()
        if (cancelled) return
        if (!result.ok) setIntegrationNotice({ tone: 'danger', text: result.message })
        else setIntegrations(result.integrations.integrations)
      }
      if (canAudit) {
        const result = await loadAudit()
        if (cancelled) return
        if (!result.ok) setAuditNotice({ tone: 'danger', text: result.message })
        else setEntries(result.trail.entries)
        setLoadingAudit(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [canAudit, canDevices, canIntegrations, canRbac, loadAudit, loadDevices, loadIntegrations, loadProfiles])

  async function refreshAudit() {
    if (!canAudit) return
    const result = await loadAudit()
    if (!result.ok) setAuditNotice({ tone: 'danger', text: result.message })
    else setEntries(result.trail.entries)
  }

  function togglePermission(permission: string) {
    setRoleEditor((current) => {
      if (!current) return current
      const selected = current.selected.includes(permission)
        ? current.selected.filter((item) => item !== permission)
        : [...current.selected, permission]
      return { ...current, selected }
    })
  }

  function submitRole() {
    if (!roleEditor) return
    setPending(true)
    setRoleNotice(null)
    setRoleSheetNotice(null)
    void (async () => {
      try {
        const result = await saveProfile({
          data: {
            id: roleEditor.id,
            code: roleEditor.code.trim(),
            name: roleEditor.name.trim(),
            permissions: roleEditor.selected,
          },
        })
        if (!result.ok) {
          setRoleSheetNotice({ tone: 'danger', text: result.message })
          setRoleNotice({ tone: 'danger', text: result.message })
          return
        }
        setRoles(result.profiles.roles)
        setRoleEditor(null)
        setRoleNotice({ tone: 'success', text: 'Perfil guardado.' })
        await refreshAudit()
      } catch {
        setRoleNotice({ tone: 'danger', text: 'dados inválidos' })
      } finally {
        setPending(false)
      }
    })()
  }

  function removeRole() {
    if (!roleEditor?.id) return
    setPending(true)
    setRoleNotice(null)
    setRoleSheetNotice(null)
    void (async () => {
      try {
        const result = await removeProfile({ data: { roleId: roleEditor.id! } })
        if (!result.ok) {
          setRoleSheetNotice({ tone: 'danger', text: result.message })
          setRoleNotice({ tone: 'danger', text: result.message })
          return
        }
        setRoles(result.profiles.roles)
        setRoleEditor(null)
        setRoleNotice({ tone: 'success', text: 'Perfil removido.' })
        await refreshAudit()
      } catch {
        setRoleNotice({ tone: 'danger', text: 'dados inválidos' })
      } finally {
        setPending(false)
      }
    })()
  }

  function submitDevice() {
    const label = deviceLabel.trim()
    if (!label) {
      setDeviceNotice({ tone: 'danger', text: 'dados inválidos' })
      return
    }
    setPending(true)
    setDeviceNotice(null)
    setPairingToken(null)
    void (async () => {
      try {
        const result = await register({ data: { label, deviceKind } })
        if (!result.ok) {
          setDeviceNotice({ tone: 'danger', text: result.message })
          return
        }
        setDevices(result.registration.devices)
        setPairingToken(result.registration.pairingToken)
        setDeviceOpen(false)
        setDeviceLabel('')
        setDeviceNotice({ tone: 'success', text: 'Aparelho registado. O token abaixo só aparece agora.' })
        await refreshAudit()
      } catch {
        setDeviceNotice({ tone: 'danger', text: 'dados inválidos' })
      } finally {
        setPending(false)
      }
    })()
  }

  function changeDevice(deviceId: string, status: 'authorized' | 'refused' | 'revoked') {
    setPending(true)
    setDeviceNotice(null)
    void (async () => {
      try {
        const result = await setStatus({ data: { deviceId, status } })
        if (!result.ok) {
          setDeviceNotice({ tone: 'danger', text: result.message })
          return
        }
        setDevices(result.devices.devices)
        await refreshAudit()
      } catch {
        setDeviceNotice({ tone: 'danger', text: 'dados inválidos' })
      } finally {
        setPending(false)
      }
    })()
  }

  function submitIntegration() {
    if (!integrationEditor) return
    const configPublic = { ...integrationEditor.configPublic }
    const reference = integrationEditor.reference.trim()
    if (reference) configPublic.reference = reference
    else delete configPublic.reference
    setPending(true)
    setIntegrationNotice(null)
    void (async () => {
      try {
        const result = await saveIntegration({
          data: {
            category: integrationEditor.category,
            provider: integrationEditor.provider,
            environment: integrationEditor.environment,
            enabled: integrationEditor.enabled,
            configPublic,
            secret: integrationEditor.secret,
          },
        })
        if (!result.ok) {
          setIntegrationNotice({ tone: 'danger', text: result.message })
          return
        }
        setIntegrations(result.integrations.integrations)
        setIntegrationEditor(null)
        setIntegrationNotice({ tone: 'success', text: 'Integração guardada. A chave não volta a ser mostrada.' })
        await refreshAudit()
      } catch {
        setIntegrationNotice({ tone: 'danger', text: 'dados inválidos' })
      } finally {
        setPending(false)
      }
    })()
  }

  const roleColumns: Array<DataTableColumn<AccessRole>> = [
    { key: 'name', header: 'Perfil', cell: (row) => row.name },
    { key: 'code', header: 'Código', cell: (row) => <span className="tabular-nums">{row.code}</span> },
    { key: 'kind', header: 'Tipo', cell: (row) => roleBadge(row) },
    {
      key: 'count',
      header: 'Permissões',
      align: 'right',
      numeric: true,
      cell: (row) => row.permissions.length,
    },
    {
      key: 'edit',
      header: 'Ação',
      cell: (row) => (
              <Btn
                size="sm"
                tone="neutral"
                onClick={() => {
                  setRoleSheetNotice(null)
                  setRoleEditor(editorFromRole(row))
                }}
              >
                Editar
              </Btn>
      ),
    },
  ]

  const deviceColumns: Array<DataTableColumn<KioskDevice>> = [
    { key: 'label', header: 'Aparelho', cell: (row) => row.label },
    {
      key: 'kind',
      header: 'Tipo',
      cell: (row) => (row.deviceKind === 'pda' ? 'PDA' : 'Ponto'),
    },
    { key: 'status', header: 'Estado', cell: (row) => deviceBadge(row.status) },
    {
      key: 'actions',
      header: 'Ação',
      cell: (row) => (
        <div className="flex flex-wrap gap-2">
          {row.status === 'pending' ? (
            <Btn size="sm" disabled={pending} onClick={() => changeDevice(row.id, 'authorized')}>
              Autorizar
            </Btn>
          ) : null}
          {row.status === 'pending' ? (
            <Btn size="sm" tone="danger" disabled={pending} onClick={() => changeDevice(row.id, 'refused')}>
              Recusar
            </Btn>
          ) : null}
          {row.status === 'authorized' ? (
            <Btn size="sm" tone="neutral" disabled={pending} onClick={() => changeDevice(row.id, 'revoked')}>
              Revogar
            </Btn>
          ) : null}
        </div>
      ),
    },
  ]

  const integrationColumns: Array<DataTableColumn<IntegrationSlot>> = [
    { key: 'category', header: 'Integração', cell: (row) => CATEGORY_LABEL[row.category] },
    { key: 'provider', header: 'Fornecedor', cell: (row) => row.provider ?? 'Por configurar' },
    {
      key: 'environment',
      header: 'Ambiente',
      cell: (row) => (
        <StatusBadge tone={row.environment === 'production' ? 'brand' : 'neutral'}>
          {row.environment === 'production' ? 'Produção' : 'Testes'}
        </StatusBadge>
      ),
    },
    {
      key: 'enabled',
      header: 'Estado',
      cell: (row) => <StatusBadge tone={row.enabled ? 'success' : 'neutral'}>{row.enabled ? 'Ativa' : 'Inativa'}</StatusBadge>,
    },
    { key: 'hint', header: 'Chave', cell: (row) => <span className="tabular-nums">{maskedKey(row.secretsHint)}</span> },
    {
      key: 'edit',
      header: 'Ação',
      cell: (row) => (
        <Btn size="sm" tone="neutral" onClick={() => setIntegrationEditor(editorFromIntegration(row))}>
          Configurar
        </Btn>
      ),
    },
  ]

  const auditColumns: Array<DataTableColumn<AuditEntry>> = [
    {
      key: 'when',
      header: 'Quando',
      align: 'right',
      numeric: true,
      cell: (row) => formatPtDateTime(row.createdAt),
    },
    { key: 'actor', header: 'Quem', cell: (row) => row.actorName ?? 'Sistema' },
    { key: 'action', header: 'Ação', cell: (row) => auditActionLabel(row.action) },
    { key: 'entity', header: 'Entidade', cell: (row) => auditEntityLabel(row.entityType) },
    { key: 'reason', header: 'Motivo', cell: (row) => row.reason ?? '—' },
  ]

  const providers = integrationEditor
    ? PROVIDERS.includes(integrationEditor.provider)
      ? PROVIDERS
      : [integrationEditor.provider, ...PROVIDERS]
    : PROVIDERS

  return (
    <div className="mt-6 flex flex-col gap-8">
      <div role="tablist" aria-label="Secções de acessos" className="flex gap-1 overflow-x-auto rounded-full bg-sand-muted p-1">
        {canRbac ? <button type="button" role="tab" aria-selected={activeTab === 'perfis'} className={`min-h-11 shrink-0 rounded-full px-4 text-sm whitespace-nowrap ${activeTab === 'perfis' ? 'bg-sand text-pine shadow-sm ring-1 ring-line' : 'text-mist hover:text-ink'}`} onClick={() => setActiveTab('perfis')}>Perfis</button> : null}
        {canDevices ? <button type="button" role="tab" aria-selected={activeTab === 'aparelhos'} className={`min-h-11 shrink-0 rounded-full px-4 text-sm whitespace-nowrap ${activeTab === 'aparelhos' ? 'bg-sand text-pine shadow-sm ring-1 ring-line' : 'text-mist hover:text-ink'}`} onClick={() => setActiveTab('aparelhos')}>Aparelhos PDA e ponto{devices.some((device) => device.status === 'pending') ? ` (${devices.filter((device) => device.status === 'pending').length} pendentes)` : ''}</button> : null}
        {canIntegrations ? <button type="button" role="tab" aria-selected={activeTab === 'integracoes'} className={`min-h-11 shrink-0 rounded-full px-4 text-sm whitespace-nowrap ${activeTab === 'integracoes' ? 'bg-sand text-pine shadow-sm ring-1 ring-line' : 'text-mist hover:text-ink'}`} onClick={() => setActiveTab('integracoes')}>Integrações</button> : null}
        {canAudit ? <button type="button" role="tab" aria-selected={activeTab === 'auditoria'} className={`min-h-11 shrink-0 rounded-full px-4 text-sm whitespace-nowrap ${activeTab === 'auditoria' ? 'bg-sand text-pine shadow-sm ring-1 ring-line' : 'text-mist hover:text-ink'}`} onClick={() => setActiveTab('auditoria')}>Auditoria</button> : null}
      </div>
      {canRbac && activeTab === 'perfis' ? (
        <section className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-lg">Perfis</h3>
            <Btn
              tone="neutral"
              onClick={() =>
                setRoleEditor({ id: null, code: '', name: '', system: false, selected: ['dashboard.view'] })
              }
            >
              Novo perfil
            </Btn>
          </div>
          {roleNotice ? <Notice tone={roleNotice.tone}>{roleNotice.text}</Notice> : null}
          <p className="text-sm text-mist">
            Cada perfil marcado pode executar as ações escolhidas. A aprovação de horas extra marca-se na aba Clínica e RH. O
            último administrador não pode ser removido nem perder a gestão de acessos.
          </p>
          <DataTable columns={roleColumns} rows={roles} />
        </section>
      ) : null}

      {canDevices && activeTab === 'aparelhos' ? (
        <section className="flex flex-col gap-4 border-t border-line pt-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-lg">Aparelhos PDA e ponto</h3>
            <Btn
              tone="neutral"
              onClick={() => {
                setDeviceLabel('')
                setDeviceKind('pda')
                setDeviceOpen(true)
              }}
            >
              Novo aparelho
            </Btn>
          </div>
          {deviceNotice ? <Notice tone={deviceNotice.tone}>{deviceNotice.text}</Notice> : null}
          {pairingToken ? (
            <Notice tone="warn">
              Token do aparelho, mostrado uma vez: <span className="tabular-nums">{pairingToken}</span>
            </Notice>
          ) : null}
          <p className="text-sm text-mist">
            {devices.filter((device) => device.status === 'pending').length} aparelhos pendentes aparecem primeiro. O aparelho nasce pendente; autorizar, recusar ou revogar fica neste lar e na auditoria. O bloqueio de PIN é do colaborador, não do aparelho.
          </p>
          <DataTable columns={deviceColumns} rows={[...devices].sort((a, b) => (a.status === 'pending' ? 0 : 1) - (b.status === 'pending' ? 0 : 1) || a.label.localeCompare(b.label))} emptyMessage="Sem aparelhos registados." />
        </section>
      ) : null}

      {canIntegrations && activeTab === 'integracoes' ? (
        <section className="flex flex-col gap-4 border-t border-line pt-6">
          <h3 className="text-lg">Integrações</h3>
          {integrationNotice ? <Notice tone={integrationNotice.tone}>{integrationNotice.text}</Notice> : null}
          <p className="text-sm text-mist">
            Pagamentos e WhatsApp; a faturação fiscal é externa. A chave é cifrada e este ecrã só mostra os últimos 4 caracteres.
          </p>
          <DataTable columns={integrationColumns} rows={integrations} />
        </section>
      ) : null}

      {canAudit && activeTab === 'auditoria' ? (
        <section className="flex flex-col gap-4 border-t border-line pt-6">
          <h3 className="text-lg">Auditoria</h3>
          {auditNotice ? <Notice tone={auditNotice.tone}>{auditNotice.text}</Notice> : null}
          <p className="text-sm text-mist">Quem fez, o quê e porquê — incluindo reaberturas com duas autorizações. Não inclui chaves de integração nem JSON.</p>
          <div className="grid gap-3 md:grid-cols-2">
            <SearchField value={auditSearch} onChange={setAuditSearch} placeholder="Pesquisar ator, ação ou entidade" ariaLabel="Pesquisar auditoria" />
            <div className="flex items-end gap-2">
              <Field label="Data" type="date" value={auditDate} onChange={(event) => setAuditDate(event.target.value)} />
              {auditDate ? <Btn size="sm" tone="neutral" onClick={() => setAuditDate('')}>Limpar</Btn> : null}
            </div>
          </div>
          <DataTable
            columns={auditColumns}
            rows={entries.filter((entry) => {
              if (auditDate && !entry.createdAt.startsWith(auditDate)) return false
              const needle = auditSearch.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
              return !needle || `${entry.actorName ?? ''} ${auditActionLabel(entry.action)} ${entry.action} ${auditEntityLabel(entry.entityType)} ${entry.entityType} ${entry.reason ?? ''}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().includes(needle)
            })}
            pageSize={25}
            loading={loadingAudit}
          />
        </section>
      ) : null}

      <Sheet open={roleEditor !== null} title={roleEditor?.id ? 'Editar perfil' : 'Novo perfil'} side="right" onClose={() => setRoleEditor(null)}>
        {roleEditor ? (
          <form
            className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pb-6"
            onSubmit={(event) => {
              event.preventDefault()
              submitRole()
            }}
          >
            {roleSheetNotice ? <Notice tone={roleSheetNotice.tone}>{roleSheetNotice.text}</Notice> : null}
            <Field label="Nome" name="roleName" value={roleEditor.name} onChange={(event) => setRoleEditor({ ...roleEditor, name: event.target.value })} />
            <Field
              label="Código"
              name="roleCode"
              value={roleEditor.code}
              disabled={roleEditor.system}
              onChange={(event) => setRoleEditor({ ...roleEditor, code: event.target.value })}
            />
            <p className="text-sm text-mist">A aprovação de horas extra não se marca aqui.</p>
            <div className="flex max-h-80 flex-col gap-4 overflow-y-auto rounded-xl border border-line p-3">
              {GROUPS.map((group) => {
                const items = PERMISSIONS.filter((permission) => isProfilePermission(permission) && group.match(permission))
                if (items.length === 0) return null
                return (
                  <fieldset key={group.title} className="flex flex-col gap-2">
                    <legend className="text-sm font-medium">{group.title}</legend>
                    {items.map((permission) => (
                      <label key={permission} className="flex items-start gap-2 text-sm">
                        <input
                          type="checkbox"
                          className="mt-0.5 size-4"
                          checked={roleEditor.selected.includes(permission)}
                          aria-label={permissionLabel(permission)}
                          onChange={() => togglePermission(permission)}
                        />
                        <span>{permissionLabel(permission)}</span>
                      </label>
                    ))}
                  </fieldset>
                )
              })}
            </div>
            <div className="flex flex-wrap gap-2">
              <Btn type="submit" disabled={pending}>
                Guardar perfil
              </Btn>
              {roleEditor.id ? (
                <Btn type="button" tone="danger" disabled={pending} onClick={removeRole}>
                  Remover perfil
                </Btn>
              ) : null}
            </div>
          </form>
        ) : null}
      </Sheet>

      <Sheet open={deviceOpen} title="Novo aparelho" side="right" onClose={() => setDeviceOpen(false)}>
        <form
          className="flex flex-col gap-4 px-4 pb-6"
          onSubmit={(event) => {
            event.preventDefault()
            submitDevice()
          }}
        >
          <Field label="Rótulo" name="deviceLabel" value={deviceLabel} onChange={(event) => setDeviceLabel(event.target.value)} />
          <Choice label="Tipo" name="deviceKind" value={deviceKind} onChange={(value) => setDeviceKind(value === 'attendance' ? 'attendance' : 'pda')}>
            <option value="pda">PDA</option>
            <option value="attendance">Ponto</option>
          </Choice>
          <Btn type="submit" disabled={pending}>
            Guardar aparelho
          </Btn>
        </form>
      </Sheet>

      <Sheet
        open={integrationEditor !== null}
        title={integrationEditor ? CATEGORY_LABEL[integrationEditor.category] : 'Integração'}
        side="right"
        onClose={() => setIntegrationEditor(null)}
      >
        {integrationEditor ? (
          <form
            className="flex flex-col gap-4 px-4 pb-6"
            onSubmit={(event) => {
              event.preventDefault()
              submitIntegration()
            }}
          >
            <p className="text-sm text-mist">
              Chave atual: <span className="tabular-nums">{maskedKey(integrationEditor.secretsHint)}</span>
            </p>
            <Choice
              label="Fornecedor"
              name="provider"
              value={integrationEditor.provider}
              onChange={(value) => setIntegrationEditor({ ...integrationEditor, provider: value })}
            >
              {providers.map((provider) => (
                <option key={provider} value={provider}>
                  {provider}
                </option>
              ))}
            </Choice>
            <Choice
              label="Ambiente"
              name="environment"
              value={integrationEditor.environment}
              onChange={(value) =>
                setIntegrationEditor({
                  ...integrationEditor,
                  environment: value === 'production' ? 'production' : 'sandbox',
                })
              }
            >
              <option value="sandbox">Testes</option>
              <option value="production">Produção</option>
            </Choice>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4"
                checked={integrationEditor.enabled}
                onChange={(event) => setIntegrationEditor({ ...integrationEditor, enabled: event.target.checked })}
              />
              Integração ativa
            </label>
            <Field
              label="Referência pública"
              name="reference"
              value={integrationEditor.reference}
              hint="Entidade, telefone ou URL pública. Não é a chave."
              onChange={(event) => setIntegrationEditor({ ...integrationEditor, reference: event.target.value })}
            />
            <Field
              label="Chave"
              name="integrationSecret"
              type="password"
              autoComplete="new-password"
              value={integrationEditor.secret}
              hint="Deixe vazio para manter a chave. O valor não volta a este ecrã."
              onChange={(event) => setIntegrationEditor({ ...integrationEditor, secret: event.target.value })}
            />
            <Btn type="submit" disabled={pending}>
              Guardar integração
            </Btn>
          </form>
        ) : null}
      </Sheet>
    </div>
  )
}
