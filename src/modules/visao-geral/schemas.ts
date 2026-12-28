export const shiftCodes = ['M', 'T', 'N'] as const
export type ShiftCode = (typeof shiftCodes)[number]

export type KpiGroup = 'clinico' | 'operacao' | 'financeiro' | 'pessoal'
export type Kpi =
  | { label: string; group: KpiGroup; kind: 'count'; value: number; detail: string | null; link?: { to: string; search?: Record<string, string> } }
  | { label: string; group: KpiGroup; kind: 'cents'; value: number; detail: string | null; link?: { to: string; search?: Record<string, string> } }
  | { label: string; group: KpiGroup; kind: 'bps'; value: number; detail: string | null; link?: { to: string; search?: Record<string, string> } }
  | { label: string; group: KpiGroup; kind: 'celsius'; tenths: number; detail: string | null; link?: { to: string; search?: Record<string, string> } }
  | { label: string; group: KpiGroup; kind: 'text'; value: string; detail: string | null; link?: { to: string; search?: Record<string, string> } }

export type ShiftAlert = {
  level: 'aviso' | 'prioridade' | 'critico'
  title: string
  residentName: string | null
  ownerName: string | null
  createdAt: string
  ageMinutes: number
}

export type ShiftUrgency = {
  key: string
  title: string
  detail: string
  owner: string
  ageMinutes: number | null
  tone: 'danger' | 'warn' | 'neutral'
  link: { to: string; search?: Record<string, string> }
}

export type ShiftMovement = {
  personName: string
  personKind: 'staff' | 'resident' | 'family' | 'visitor'
  openedAt: string
  closedAt: string | null
}

export type ShiftOrder = {
  title: string
  place: string
  status: 'aberta' | 'em_curso'
  priority: 'baixa' | 'normal' | 'alta' | 'urgente'
  totalCents: number | null
}

export type ShiftCrew = {
  staffName: string
  cellCode: string
}

export type ShiftBoard = {
  shiftDate: string
  shiftCode: ShiftCode
  handover: 'rascunho' | 'aprovado' | 'por_criar' | null
  visitWindow: { start: string; end: string } | null
  holidayName: string | null
  pdaPinDefined: boolean | null
  kpis: Kpi[]
  urgencies: ShiftUrgency[]
  alerts: ShiftAlert[] | null
  movements: ShiftMovement[] | null
  movementDay: string | null
  orders: ShiftOrder[] | null
  crew: ShiftCrew[] | null
}

export type ShiftSources = {
  residents: Array<{ status: string; watch: boolean }> | null
  alerts: Array<{ level: string; status: string; title: string; residentName: string | null; ownerName: string | null; createdAt: string }> | null
  nursing: {
    tempHighTenths: number
    meds: Array<{ status: string; residentName: string; name: string; dueTime: string | null }>
    vitals: Array<{ residentName: string; occurredAt: string; tempTenths: number | null }>
  } | null
  handover: { status: string } | null
  map: { occupiedRooms: number; lodgingRooms: number; occupiedBeds: number; lodgingBeds: number; occupancyBps: number } | null
  orders: Array<{ title: string; place: string; status: string; priority: string; totalCents: number | null; openedAt: string; providerName: string | null }> | null
  gate: {
    day: string
    passes: Array<{ personName: string; personKind: string; openedAt: string; closedAt: string | null }>
  } | null
  visits: Array<{ status: string; visitorName: string; residentName: string; scheduledAt: string }> | null
  scale: Array<{ staffName: string; workDate: string; cellCode: string }> | null
  attendance: { records: Array<{ workDate: string; clockOut: string | null }>; overtime: Array<{ status: string }> } | null
  vacations: Array<{ status: string }> | null
  cash: { receivableCents: number; closingReceivableCents: number; legacyReceivableCents: number; payableCents: number; netOpenCents: number; stockCents: number } | null
  stockLow: number | null
  invoices: Array<{ status: string; totalCents: number; paidCents: number }> | null
  closings: Array<{ status: string; residentName: string; dueDate: string; openCents: number }> | null
  facility: { visitHoursStart: string; visitHoursEnd: string; holidays: Array<{ holidayDate: string; name: string }> } | null
  clinicalTenths: number | null
  fieldResidents: number | null
  own: { cellCode: string | null; vacationLeft: number; clockedIn: boolean; pinDefined: boolean } | null
}
