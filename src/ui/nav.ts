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

type InactiveTo = '/visao-geral' | '/rececao' | '/estrutura' | '/rh' | '/financeiro'
type RoutedTo = '/clinica' | '/rh' | '/configuracao'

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
}

export type AppNavItem = InactiveNavItem | RoutedNavItem

export const APP_NAV: AppNavItem[] = [
  { label: 'Visão Geral', to: '/visao-geral', icon: LayoutDashboard, permissionPrefixes: ['dashboard.'], routed: false },
  { label: 'Utentes e Clínica', to: '/clinica', icon: Stethoscope, permissionPrefixes: ['clinica.'], routed: true },
  { label: 'Receção e Famílias', to: '/rececao', icon: DoorOpen, permissionPrefixes: ['rececao.'], routed: false },
  {
    label: 'Instalações',
    to: '/estrutura',
    icon: Building2,
    permissionPrefixes: ['estrutura.', 'maintenance.'],
    routed: false,
  },
  { label: 'Equipa e RH', to: '/rh', icon: Users, permissionPrefixes: ['rh.'], routed: true },
  { label: 'Financeiro', to: '/financeiro', icon: Wallet, permissionPrefixes: ['financeiro.'], routed: false },
  { label: 'Configuração', to: '/configuracao', icon: Settings, permissionPrefixes: ['config.'], routed: true },
]

export function navItemVisible(item: AppNavItem, permissions: readonly string[]): boolean {
  return item.permissionPrefixes.some((prefix) => permissions.some((permission) => permission.startsWith(prefix)))
}

export function firstAccessiblePath(permissions: readonly string[]): RoutedTo | null {
  for (const item of APP_NAV) {
    if (item.routed && navItemVisible(item, permissions)) return item.to
  }
  return null
}
