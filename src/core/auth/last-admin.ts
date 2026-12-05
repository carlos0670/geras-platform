export type LastAdminGuard = {
  activeAdminCount: number
  targetIsActiveAdmin: boolean
  willRemainActiveAdmin: boolean
}

export function assertLastAdminSurvives(input: LastAdminGuard): void {
  // ADR-0003: o último admin ativo não é desativado nem perde o perfil.
  if (input.targetIsActiveAdmin && input.activeAdminCount <= 1 && !input.willRemainActiveAdmin) {
    throw new Error('o último admin ativo não pode ser desativado nem perder o perfil admin')
  }
}
