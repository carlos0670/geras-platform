import {
  Building2,
  ClipboardList,
  DoorOpen,
  LayoutDashboard,
  Settings,
  Stethoscope,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react'

type RoutedTo =
  | '/visao-geral'
  | '/tickets'
  | '/clinica'
  | '/rececao'
  | '/estrutura'
  | '/rh'
  | '/financeiro'
  | '/configuracao'

type RoutedNavItem = {
  label: string
  to: RoutedTo
  icon: LucideIcon
  permissionPrefixes: readonly string[]
  routed: true
}

export type AppNavItem = RoutedNavItem

export const APP_NAV: AppNavItem[] = [
  { label: 'Visão Geral', to: '/visao-geral', icon: LayoutDashboard, permissionPrefixes: ['dashboard.'], routed: true },
  { label: 'Tickets', to: '/tickets', icon: ClipboardList, permissionPrefixes: ['tickets.'], routed: true },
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
  // Página pessoal não é item do menu de trabalho: é sessão separada, com
  // troca confirmada por palavra-passe a partir do AppShell.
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
