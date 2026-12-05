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

type NavTarget = '/visao-geral' | '/clinica' | '/rececao' | '/estrutura' | '/rh' | '/financeiro'

type InactiveNavItem = {
  label: string
  to: NavTarget
  icon: LucideIcon
  permissionPrefixes: readonly string[]
  routed: false
}

type ConfigNavItem = {
  label: string
  to: '/configuracao'
  icon: LucideIcon
  permissionPrefixes: readonly string[]
  routed: true
}

export type AppNavItem = InactiveNavItem | ConfigNavItem

export const APP_NAV: AppNavItem[] = [
  { label: 'Visão Geral', to: '/visao-geral', icon: LayoutDashboard, permissionPrefixes: ['dashboard.'], routed: false },
  { label: 'Utentes e Clínica', to: '/clinica', icon: Stethoscope, permissionPrefixes: ['clinica.'], routed: false },
  { label: 'Receção e Famílias', to: '/rececao', icon: DoorOpen, permissionPrefixes: ['rececao.'], routed: false },
  {
    label: 'Instalações',
    to: '/estrutura',
    icon: Building2,
    permissionPrefixes: ['estrutura.', 'maintenance.'],
    routed: false,
  },
  { label: 'Equipa e RH', to: '/rh', icon: Users, permissionPrefixes: ['rh.'], routed: false },
  { label: 'Financeiro', to: '/financeiro', icon: Wallet, permissionPrefixes: ['financeiro.'], routed: false },
  { label: 'Configuração', to: '/configuracao', icon: Settings, permissionPrefixes: ['config.'], routed: true },
]

export function navItemVisible(item: AppNavItem, permissions: readonly string[]): boolean {
  return item.permissionPrefixes.some((prefix) => permissions.some((permission) => permission.startsWith(prefix)))
}
