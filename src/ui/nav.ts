import {
  Building2,
  DoorOpen,
  LayoutDashboard,
  Settings,
  Stethoscope,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react'

export type AppNavItem = {
  label: string
  to: '/visao-geral' | '/clinica' | '/rececao' | '/estrutura' | '/rh' | '/financeiro' | '/configuracao'
  icon: LucideIcon
}

export const APP_NAV: AppNavItem[] = [
  { label: 'Visão Geral', to: '/visao-geral', icon: LayoutDashboard },
  { label: 'Utentes e Clínica', to: '/clinica', icon: Stethoscope },
  { label: 'Receção e Famílias', to: '/rececao', icon: DoorOpen },
  { label: 'Instalações', to: '/estrutura', icon: Building2 },
  { label: 'Equipa e RH', to: '/rh', icon: Users },
  { label: 'Financeiro', to: '/financeiro', icon: Wallet },
  { label: 'Configuração', to: '/configuracao', icon: Settings },
]
