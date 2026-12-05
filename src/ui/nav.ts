import {
  Building2,
  DoorOpen,
  LayoutDashboard,
  Settings,
  Stethoscope,
  UserRound,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react'

type InactiveTo = '/visao-geral'
type RoutedTo = '/clinica' | '/rececao' | '/estrutura' | '/rh' | '/financeiro' | '/configuracao' | '/pessoal'

type InactiveNavItem = {
  label: string
  to: InactiveTo
  icon: LucideIcon
  permissionPrefixes: readonly string[]
  routed: false
}

type RoutedNavItem = {
  label: string
  to: RoutedTo
  icon: LucideIcon
  permissionPrefixes: readonly string[]
  routed: true
  session?: boolean
}

export type AppNavItem = InactiveNavItem | RoutedNavItem

export const APP_NAV: AppNavItem[] = [
  { label: 'Visão Geral', to: '/visao-geral', icon: LayoutDashboard, permissionPrefixes: ['dashboard.'], routed: false },
  { label: 'Utentes e Clínica', to: '/clinica', icon: Stethoscope, permissionPrefixes: ['clinica.'], routed: true },
  { label: 'Receção e Famílias', to: '/rececao', icon: DoorOpen, permissionPrefixes: ['rececao.'], routed: true },
  {
    label: 'Instalações',
    to: '/estrutura',
    icon: Building2,
    permissionPrefixes: ['estrutura.', 'maintenance.'],
    routed: true,
  },
  { label: 'Equipa e RH', to: '/rh', icon: Users, permissionPrefixes: ['rh.'], routed: true },
  { label: 'Financeiro', to: '/financeiro', icon: Wallet, permissionPrefixes: ['financeiro.'], routed: true },
  { label: 'Configuração', to: '/configuracao', icon: Settings, permissionPrefixes: ['config.'], routed: true },
  { label: 'Página Pessoal', to: '/pessoal', icon: UserRound, permissionPrefixes: [], session: true, routed: true },
]

export function navItemVisible(item: AppNavItem, permissions: readonly string[]): boolean {
  if (item.routed && item.session) return true
  return item.permissionPrefixes.some((prefix) => permissions.some((permission) => permission.startsWith(prefix)))
}

export function firstAccessiblePath(permissions: readonly string[]): RoutedTo | null {
  for (const item of APP_NAV) {
    if (item.routed && navItemVisible(item, permissions)) return item.to
  }
  return null
}
