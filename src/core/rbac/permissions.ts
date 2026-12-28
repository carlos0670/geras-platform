// Catálogo único de docs/RBAC.md. A autorização compara estas strings, nunca um nome de perfil.
export const PERMISSIONS = [
  'dashboard.view',
  'clinica.resident.view',
  'clinica.resident.write',
  'clinica.resident.watch',
  'clinica.nursing.view',
  'clinica.meds.write',
  'clinica.vitals.write',
  'clinica.note.write',
  'clinica.note.sign',
  'clinica.note.validate',
  'clinica.alert.view',
  'clinica.alert.resolve',
  'clinica.handover.write',
  'pda.record.create',
  'rececao.portaria.manage',
  'rececao.visit.view',
  'rececao.visit.manage',
  'rececao.family.communicate',
  'estrutura.floors.view',
  'estrutura.equipment.manage',
  'maintenance.order.create',
  'maintenance.order.manage',
  'rh.staff.view',
  'rh.staff.manage',
  'rh.staff.salary_view',
  'rh.scale.view',
  'rh.scale.manage',
  'rh.scale.edit_past',
  'rh.vacation.approve',
  'rh.swap.view_all',
  'rh.swap.confirm',
  'rh.attendance.manage',
  'rh.overtime.approve',
  'rh.timesheet.close',
  'financeiro.contract_template.manage',
  'financeiro.contract.manage',
  'financeiro.charge.manage',
  'financeiro.invoice.view',
  'financeiro.invoice.issue',
  'financeiro.whatsapp.notify',
  'financeiro.stock.view',
  'financeiro.stock.consume',
  'financeiro.stock.manage',
  'financeiro.purchase.request',
  'financeiro.purchase.approve',
  'financeiro.bill.manage',
  'financeiro.cashflow.view',
  'config.facility.manage',
  'config.spaces.manage',
  'config.pricing.manage',
  'config.clinical_mode.manage',
  'config.rbac.manage',
  'config.devices.manage',
  'config.integrations.manage',
  'config.audit.view',
  'tickets.create',
  'tickets.own_sector.view',
  'tickets.own_sector.manage',
  'tickets.all.view',
  'tickets.admin',
] as const

export const ROLE_CODES = [
  'admin',
  'direcao',
  'enfermagem',
  'aad',
  'rececao',
  'financeiro',
  'manutencao',
  'chefia_cuidados',
  'rh',
] as const

export type Permission = (typeof PERMISSIONS)[number]
export type RoleCode = (typeof ROLE_CODES)[number]

const permissionSet = new Set<string>(PERMISSIONS)

export function isPermission(value: string): value is Permission {
  return permissionSet.has(value)
}

export function hasConfigAccess(permissions: readonly string[]): boolean {
  return permissions.some((permission) => permission.startsWith('config.'))
}
