export function readDraft(staffId: string, slot: string): string | null {
  try {
    return sessionStorage.getItem(`geras:${staffId}:/clinica:${slot}`)
  } catch {
    return null
  }
}

export function writeDraft(staffId: string, slot: string, value: string): void {
  try {
    const key = `geras:${staffId}:/clinica:${slot}`
    if (!value) sessionStorage.removeItem(key)
    else sessionStorage.setItem(key, value)
  } catch {
    // O rascunho local é opcional quando o navegador recusa o armazenamento.
  }
}
