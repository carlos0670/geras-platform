import { HttpError } from '../../core/auth/http-error.ts'
import { requirePermission } from '../../core/auth/require-permission.ts'
import { loadWorkContext } from '../../core/auth/work-context.ts'
import { listAlerts, listResidents, readHandoverView, readNursing } from '../clinica/service.ts'
import { readMap, readOrders } from '../estrutura/service.ts'
import { readBilling, readCashflow, readStock } from '../financeiro/service.ts'
import { readClinicalSettings, readFacilityIdentity } from '../gestao/service.ts'
import { readFieldBoard } from '../pda/service.ts'
import { readGate, readVisits } from '../rececao/service.ts'
import { readAttendance, readOwnDesk, readScale, readVacations } from '../rh/service.ts'
import { composeShiftBoard, currentShift } from './rules.ts'
import type { ShiftBoard, ShiftSources } from './schemas.ts'

async function slice<T>(enabled: boolean, load: () => Promise<T>): Promise<T | null> {
  if (!enabled) return null
  try {
    return await load()
  } catch (error) {
    if (error instanceof HttpError && error.status === 403) return null
    throw error
  }
}

function allowed(permissions: readonly string[], anyOf: readonly string[]): boolean {
  return anyOf.some((permission) => permissions.includes(permission))
}

function monthOf(iso: string): { year: number; month: number } {
  return { year: Number(iso.slice(0, 4)), month: Number(iso.slice(5, 7)) }
}

export async function readShiftPanel(token: string | null, now = new Date()): Promise<ShiftBoard> {
  // ADR-0003: uma permissão atómica, antes de ler os outros módulos.
  await requirePermission({ token, area: 'work', permission: 'dashboard.view' })
  const context = await loadWorkContext(token)
  if (!context.authenticated) throw new HttpError(401, 'sessão inválida')
  const permissions = context.permissions
  const shift = currentShift(now)
  const month = monthOf(shift.shiftDate)

  // ADR-0001: cada número sai do service.ts do domínio. Este módulo não tem SQL.
  const [residents, alerts, nursing, handover, map, orders, gate, visits, scale, attendance, vacations, cash, stock, billing, facility, clinical, field, own] =
    await Promise.all([
      slice(allowed(permissions, ['clinica.resident.view']), () => listResidents(token)),
      slice(allowed(permissions, ['clinica.alert.view']), () => listAlerts(token)),
      slice(allowed(permissions, ['clinica.nursing.view']), () => readNursing(token)),
      slice(allowed(permissions, ['clinica.handover.write']), () => readHandoverView(token, shift)),
      slice(allowed(permissions, ['estrutura.floors.view']), () => readMap(token)),
      slice(allowed(permissions, ['maintenance.order.manage', 'maintenance.order.create']), () => readOrders(token)),
      slice(allowed(permissions, ['rececao.portaria.manage']), () => readGate(token)),
      slice(allowed(permissions, ['rececao.visit.view']), () => readVisits(token)),
      slice(allowed(permissions, ['rh.scale.view']), () => readScale(token, month)),
      slice(allowed(permissions, ['rh.attendance.manage', 'rh.timesheet.close', 'rh.overtime.approve']), () =>
        readAttendance(token, { refYear: null, refMonth: null }),
      ),
      slice(allowed(permissions, ['rh.scale.view', 'rh.vacation.approve']), () => readVacations(token)),
      slice(allowed(permissions, ['financeiro.cashflow.view']), () => readCashflow(token)),
      slice(allowed(permissions, ['financeiro.stock.view', 'financeiro.stock.consume', 'financeiro.stock.manage']), () => readStock(token)),
      slice(
        allowed(permissions, ['financeiro.invoice.view', 'financeiro.invoice.issue', 'financeiro.charge.manage', 'financeiro.whatsapp.notify']),
        () => readBilling(token),
      ),
      slice(allowed(permissions, ['config.facility.manage']), () => readFacilityIdentity(token)),
      slice(allowed(permissions, ['config.clinical_mode.manage']), () => readClinicalSettings(token)),
      slice(allowed(permissions, ['pda.record.create']), () => readFieldBoard(token)),
      // Resumo do próprio posto no painel de trabalho; a página pessoal
      // completa continua a exigir sessão pessoal (troca de área).
      slice(true, () =>
        readOwnDesk(
          { facilityId: context.facility.id ?? '', staffId: context.staff.id },
          month,
        ).catch(() => null),
      ),
    ])

  const sources: ShiftSources = {
    residents: residents ? residents.residents.map((row) => ({ status: row.status, watch: row.watch })) : null,
    alerts: alerts
      ? alerts.alerts.map((row) => ({
          level: row.level,
          status: row.status,
          title: row.title,
          residentName: row.residentName,
          ownerName: row.ownerName,
          createdAt: row.createdAt,
        }))
      : null,
    nursing: nursing
      ? {
          tempHighTenths: nursing.tempHighTenths,
          meds: nursing.meds.map((row) => ({ status: row.status, residentName: row.residentName, name: row.name, dueTime: row.dueTime })),
          vitals: nursing.vitals.map((row) => ({
            residentName: row.residentName,
            occurredAt: row.occurredAt,
            tempTenths: row.tempTenths,
          })),
        }
      : null,
    handover: handover ? { status: handover.status } : null,
    map: map
      ? { occupiedRooms: map.occupiedRooms, lodgingRooms: map.lodgingRooms, occupiedBeds: map.occupiedBeds, lodgingBeds: map.lodgingBeds, occupancyBps: map.occupancyBps }
      : null,
    orders: orders
      ? orders.orders.map((row) => ({
          title: row.title,
          place: row.place,
          status: row.status,
          priority: row.priority,
          totalCents: allowed(permissions, ['financeiro.cashflow.view']) ? row.totalCents : null,
          openedAt: row.openedAt,
          providerName: row.providerName,
        }))
      : null,
    gate: gate
      ? {
          day: gate.day,
          passes: gate.passes.map((row) => ({
            personName: row.personName,
            personKind: row.personKind,
            openedAt: row.openedAt,
            closedAt: row.closedAt,
          })),
        }
      : null,
    visits: visits ? visits.visits.map((row) => ({ status: row.status, visitorName: row.visitorName, residentName: row.residentName, scheduledAt: row.scheduledAt })) : null,
    scale: scale
      ? scale.cells.map((row) => ({ staffName: row.staffName, workDate: row.workDate, cellCode: row.cellCode }))
      : null,
    attendance: attendance
      ? {
          records: attendance.records.map((row) => ({ workDate: row.workDate, clockOut: row.clockOut })),
          overtime: attendance.overtime.map((row) => ({ status: row.status })),
        }
      : null,
    vacations: vacations ? vacations.requests.map((row) => ({ status: row.status })) : null,
    cash: cash
      ? { receivableCents: cash.receivableCents, closingReceivableCents: cash.closingReceivableCents, legacyReceivableCents: cash.legacyReceivableCents, payableCents: cash.payableCents, netOpenCents: cash.netOpenCents, stockCents: cash.stockCents }
      : null,
    stockLow: stock ? stock.items.filter((row) => row.low && row.active).length : null,
    invoices: billing
      ? billing.invoices.map((row) => ({ status: row.status, totalCents: row.totalCents, paidCents: row.paidCents }))
      : null,
    closings: billing
      ? billing.closings.map((row) => ({ status: row.status, residentName: row.residentName, dueDate: row.dueOn, openCents: row.openCents }))
      : null,
    facility: facility
      ? {
          visitHoursStart: facility.visitHoursStart,
          visitHoursEnd: facility.visitHoursEnd,
          holidays: facility.holidays.map((row) => ({ holidayDate: row.holidayDate, name: row.name })),
        }
      : null,
    clinicalTenths: clinical?.vitalTempHighTenths ?? null,
    fieldResidents: field ? field.residents.length : null,
    own: own
      ? {
          cellCode: own.shifts.find((row) => row.workDate === shift.shiftDate)?.cellCode ?? null,
          vacationLeft: own.vacationLeft,
          clockedIn: own.attendance.some((row) => row.workDate === shift.shiftDate && row.clockOut === null),
          pinDefined: own.pinDefined,
        }
      : null,
  }

  return composeShiftBoard(sources, now)
}
