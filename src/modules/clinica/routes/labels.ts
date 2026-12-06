import type { StatusTone } from '../../../ui/StatusBadge.tsx'
import type { AlertLevel, AlertStatus, HandoverStatus, MedStatus, NoteStatus, ResidentStatus, StayRegime } from '../schemas.ts'

export function residentTone(status: ResidentStatus): StatusTone {
  if (status === 'ativo') return 'success'
  if (status === 'internado') return 'brand'
  if (status === 'obito') return 'danger'
  return 'neutral'
}

export function regimeTone(regime: StayRegime): StatusTone {
  if (regime === 'centro_dia') return 'brand'
  if (regime === 'fim_de_semana') return 'neutral'
  return 'success'
}

export function regimeLabel(regime: StayRegime): string {
  if (regime === 'centro_dia') return 'Centro de Dia'
  if (regime === 'fim_de_semana') return 'Fim de semana'
  return 'Permanente'
}

export function residentLabel(status: ResidentStatus): string {
  if (status === 'ativo') return 'Ativo'
  if (status === 'internado') return 'Internado'
  if (status === 'alta') return 'Alta'
  return 'Óbito'
}

export function medTone(status: MedStatus): StatusTone {
  if (status === 'administrado') return 'success'
  if (status === 'recusado') return 'danger'
  return 'warn'
}

export function medLabel(status: MedStatus): string {
  if (status === 'aprazado') return 'Aprazado'
  if (status === 'sos') return 'SOS'
  if (status === 'administrado') return 'Administrado'
  return 'Recusado'
}

export function noteTone(status: NoteStatus): StatusTone {
  if (status === 'rascunho') return 'neutral'
  if (status === 'publicada') return 'success'
  return 'brand'
}

export function noteLabel(status: NoteStatus): string {
  if (status === 'rascunho') return 'Rascunho'
  if (status === 'assinada') return 'Assinada'
  if (status === 'validada') return 'Validada'
  return 'Publicada'
}

export function alertLevelTone(level: AlertLevel): StatusTone {
  if (level === 'critico') return 'danger'
  return 'warn'
}

export function alertLevelLabel(level: AlertLevel): string {
  if (level === 'critico') return 'Crítico'
  if (level === 'prioridade') return 'Prioridade'
  return 'Aviso'
}

export function alertStatusTone(status: AlertStatus): StatusTone {
  if (status === 'resolvido') return 'success'
  if (status === 'visto') return 'brand'
  return 'danger'
}

export function alertStatusLabel(status: AlertStatus): string {
  if (status === 'resolvido') return 'Resolvido'
  if (status === 'visto') return 'Visto'
  return 'Aberto'
}

export function handoverTone(status: HandoverStatus | 'por_criar'): StatusTone {
  if (status === 'aprovado') return 'success'
  return 'neutral'
}

export function handoverLabel(status: HandoverStatus | 'por_criar'): string {
  if (status === 'aprovado') return 'Aprovado'
  if (status === 'rascunho') return 'Rascunho'
  return 'Por criar'
}

export function shiftLabel(code: 'M' | 'T' | 'N'): string {
  if (code === 'M') return 'Manhã'
  if (code === 'T') return 'Tarde'
  return 'Noite'
}
