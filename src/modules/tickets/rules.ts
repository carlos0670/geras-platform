import { HttpError } from '../../core/auth/http-error.ts'
import type { Permission } from '../../core/rbac/permissions.ts'
import {
  TICKET_SECTORS,
  type ClosureMode,
  type SubtaskStatus,
  type TicketSector,
  type TicketSource,
  type TicketStatus,
} from './schemas.ts'

// ADR-0009: fecho duplo definido automaticamente pela origem do ticket.
export function closureModeForSource(source: TicketSource): ClosureMode {
  return source === 'panel' ? 'requester_confirmation' : 'internal'
}

// ADR-0009: privacidade segura do utente — pronome de tratamento + último nome (nunca NIF/SNS/clínica).
export function formatResidentSafeLabel(salutation: string | null | undefined, fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean)
  const lastName = parts.length > 0 ? parts[parts.length - 1]! : 'Utente'
  const cleanSalutation = salutation?.trim()
  if (cleanSalutation === 'Sr.' || cleanSalutation === 'Sra.' || cleanSalutation === 'D.ª') {
    return `${cleanSalutation} ${lastName}`
  }
  return `Utente ${lastName}`
}

// ADR-0003: setores visíveis são derivados exclusivamente de permissões atómicas (nunca de perfil ou cargo).
export function sectorsForPermissions(permissions: readonly Permission[]): TicketSector[] {
  const set = new Set<Permission>(permissions)
  if (set.has('tickets.all.view')) {
    return [...TICKET_SECTORS]
  }
  const sectors: TicketSector[] = []
  if (set.has('rececao.portaria.manage') || set.has('rececao.visit.view')) {
    sectors.push('rececao')
  }
  if (set.has('financeiro.invoice.view') || set.has('financeiro.contract.manage') || set.has('financeiro.bill.manage')) {
    sectors.push('financeiro')
  }
  if (set.has('maintenance.order.manage') || set.has('estrutura.equipment.manage')) {
    sectors.push('manutencao')
  }
  if (set.has('clinica.nursing.view') || set.has('clinica.meds.write')) {
    sectors.push('enfermagem')
  }
  if (set.has('pda.record.create') && !set.has('clinica.nursing.view')) {
    sectors.push('cuidados')
  }
  if (
    set.has('rh.staff.manage') ||
    set.has('rh.scale.manage') ||
    set.has('rh.vacation.approve') ||
    set.has('rh.swap.confirm')
  ) {
    sectors.push('rh')
  }
  return sectors
}

export function primarySectorForPermissions(permissions: readonly Permission[]): TicketSector | null {
  const set = new Set<Permission>(permissions)
  if (set.has('tickets.all.view')) return 'direcao'
  const sectors = sectorsForPermissions(permissions)
  return sectors[0] ?? null
}

export function canViewSectorPrivateData(
  sector: TicketSector,
  viewerSectors: readonly TicketSector[],
  canViewAll: boolean,
): boolean {
  return canViewAll || viewerSectors.includes(sector)
}

export function canManageSectorSubtask(
  sector: TicketSector,
  viewerSectors: readonly TicketSector[],
  permissions: readonly Permission[],
): boolean {
  const set = new Set<Permission>(permissions)
  if (set.has('tickets.admin')) return true
  if (!set.has('tickets.own_sector.manage')) return false
  return viewerSectors.includes(sector)
}

// ADR-0009: máquina de estado fechada com trava de sub-tarefas obrigatórias e fecho duplo.
export function assertTicketTransition(input: {
  current: TicketStatus
  next: TicketStatus
  closureMode: ClosureMode
  requiredTotal: number
  requiredDone: number
}): void {
  const { current, next, closureMode, requiredTotal, requiredDone } = input
  if (current === next) {
    throw new HttpError(400, 'o ticket já se encontra neste estado')
  }
  if (current === 'concluido' || current === 'cancelado') {
    throw new HttpError(400, 'ticket em estado terminal não pode ser alterado')
  }

  const allowed: Record<TicketStatus, readonly TicketStatus[]> = {
    aberto: ['em_curso', 'cancelado'],
    em_curso:
      closureMode === 'internal'
        ? ['aguardando_info', 'concluido', 'cancelado']
        : ['aguardando_info', 'aguardando_confirmacao', 'cancelado'],
    aguardando_info: ['em_curso', 'cancelado'],
    aguardando_confirmacao: ['concluido', 'em_curso'],
    concluido: [],
    cancelado: [],
  }

  if (!allowed[current].includes(next)) {
    throw new HttpError(400, 'transição de estado inválida para este ticket')
  }

  if ((next === 'aguardando_confirmacao' || next === 'concluido') && requiredTotal > 0 && requiredDone < requiredTotal) {
    throw new HttpError(400, 'existem sub-tarefas obrigatórias ainda por concluir')
  }
}

export function assertCanConfirmOrReopen(input: {
  requesterStaffId: string
  actorStaffId: string
  hasTicketsAdmin: boolean
  substitutionReason?: string
}): { isSubstitution: boolean; reason: string | null } {
  if (input.actorStaffId === input.requesterStaffId) {
    return { isSubstitution: false, reason: null }
  }
  if (!input.hasTicketsAdmin) {
    // ADR-0009: apenas quem abriu o ticket (ou tickets.admin em substituição) pode confirmar ou devolver.
    throw new HttpError(403, 'apenas quem abriu o ticket ou a direção pode confirmar ou devolver')
  }
  const clean = input.substitutionReason?.trim() ?? ''
  if (clean.length < 3) {
    throw new HttpError(400, 'indique o motivo da confirmação em substituição')
  }
  return { isSubstitution: true, reason: clean }
}

export function isSubtaskStatusTransitionAllowed(current: SubtaskStatus, next: SubtaskStatus): boolean {
  return current !== next
}

export type DefaultSubtaskSpec = {
  sector: TicketSector
  title: string
  sectorInstructions: string
  required: boolean
}

const DEFAULT_ADMISSION_TITLES: Record<TicketSector, string> = {
  rececao: 'Validar documentos civis, contacto de emergência e orientar família sobre horários de visita',
  financeiro: 'Criar contrato, validar mensalidade e confirmar responsável financeiro',
  manutencao: 'Preparar e inspecionar quarto (cama, campainha, iluminação, barras de apoio)',
  enfermagem: 'Rececionar medicação inicial, validar plano terapêutico e registar vitais de entrada',
  cuidados: 'Preparar acolhimento no piso, enxoval e alinhar equipa de turno',
  rh: 'Ajustar alocação da equipa se necessário',
  direcao: 'Validar coordenação geral da admissão',
}

const DEFAULT_ROOM_CHANGE_TITLES: Record<TicketSector, string> = {
  direcao: 'Acompanhar transferência de quarto e validar atualização da ficha',
  enfermagem: 'Atualizar localização clínica e plano de medicação no novo quarto',
  cuidados: 'Apoiar mudança de pertences e adaptação do utente ao novo quarto',
  manutencao: 'Preparar novo quarto e rever quarto de origem após transferência',
  rececao: 'Atualizar localização do utente para orientação de visitas',
  financeiro: 'Rever mensalidade caso altere a tipologia do quarto',
  rh: 'Rever impacto na escala da equipa',
}

const DEFAULT_DISCHARGE_TITLES: Record<TicketSector, string> = {
  direcao: 'Confirmar encerramento administrativo da estadia',
  enfermagem: 'Preparar nota de alta e entrega da medicação restante',
  cuidados: 'Preparar pertences pessoais do utente para entrega',
  financeiro: 'Fechar conta corrente e emitir acerto final',
  rececao: 'Registar saída na portaria e encerrar contactos de visita',
  manutencao: 'Higienizar, rever equipamentos e libertar quarto',
  rh: 'Atualizar necessidade de equipa após saída',
}

const DEFAULT_INSPECTION_TITLES: Record<TicketSector, string> = {
  direcao: 'Coordenar checklist geral da vistoria',
  enfermagem: 'Verificar conformidade clínica, medicação e registos',
  manutencao: 'Inspecionar instalações, segurança e equipamentos',
  cuidados: 'Validar condições de conforto, enxoval e rotinas de piso',
  financeiro: 'Confirmar documentação administrativa e inventários',
  rececao: 'Verificar livro de registos e acessos da portaria',
  rh: 'Confirmar documentação e escalas da equipa',
}

export function buildDefaultSubtasks(input: {
  templateCode?: string | null
  sectors: readonly TicketSector[]
  sectorInstructions?: Partial<Record<TicketSector, string>>
  fallbackTitle: string
}): DefaultSubtaskSpec[] {
  const uniqueSectors = [...new Set(input.sectors)]
  const titlesMap =
    input.templateCode === 'admissao'
      ? DEFAULT_ADMISSION_TITLES
      : input.templateCode === 'mudanca_quarto'
        ? DEFAULT_ROOM_CHANGE_TITLES
        : input.templateCode === 'alta'
          ? DEFAULT_DISCHARGE_TITLES
          : input.templateCode === 'vistoria'
            ? DEFAULT_INSPECTION_TITLES
            : null

  return uniqueSectors.map((sector) => ({
    sector,
    title: titlesMap?.[sector] ?? input.fallbackTitle,
    sectorInstructions: input.sectorInstructions?.[sector]?.trim() ?? '',
    required: true,
  }))
}
