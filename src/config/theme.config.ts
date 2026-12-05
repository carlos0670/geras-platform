export interface FacilityThemeConfig {
  facilityName: string;
  logoUrl: string | null;
  colors: {
    pine: string;
    pineDeep: string;
    pineSubtle: string;
    paper: string;
  };
}

/**
 * Configuração padrão White-Label (Paleta Pinheiro Manso).
 * Em runtime, os valores cadastrados na tabela `facilities` sobrescrevem estes defaults
 * via CSS Custom Properties no elemento root.
 */
export const DEFAULT_THEME_CONFIG: FacilityThemeConfig = {
  facilityName: "G.E.R.A.S.",
  logoUrl: null,
  colors: {
    pine: "#1b4332",
    pineDeep: "#0f281e",
    pineSubtle: "#e9f2ec",
    paper: "#f4f6f4",
  },
};

export function applyFacilityTheme(theme: Partial<FacilityThemeConfig["colors"]>): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement.style;
  if (theme.pine) root.setProperty("--color-pine", theme.pine);
  if (theme.pineDeep) root.setProperty("--color-pine-deep", theme.pineDeep);
  if (theme.pineSubtle) root.setProperty("--color-pine-subtle", theme.pineSubtle);
  if (theme.paper) root.setProperty("--color-paper", theme.paper);
}
