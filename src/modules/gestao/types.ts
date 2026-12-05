import { DEFAULT_THEME_CONFIG, type FacilityThemeConfig } from '../../config/theme.config.ts'

export type HolidayScope = 'nacional' | 'municipal' | 'lar'

export type FacilityHoliday = {
  id: string
  holidayDate: string
  name: string
  scope: HolidayScope
}

export type FacilityIdentity = {
  name: string
  legalName: string
  taxId: string
  address: string
  postalCode: string
  city: string
  municipality: string
  phone: string
  email: string
  invoiceSeriesPrefix: string
  launchOn: string
  visitHoursStart: string
  visitHoursEnd: string
  brandPrimaryHex: string
  brandPrimaryDeepHex: string
  brandSubtleHex: string
  brandPaperHex: string
  logoUrl: string | null
  holidays: FacilityHoliday[]
}

export function facilityBrand(
  identity: FacilityIdentity,
  colors?: FacilityThemeConfig['colors'],
): FacilityThemeConfig {
  return {
    facilityName: identity.name || DEFAULT_THEME_CONFIG.facilityName,
    logoUrl: identity.logoUrl,
    colors: colors ?? {
      pine: identity.brandPrimaryHex,
      pineDeep: identity.brandPrimaryDeepHex,
      pineSubtle: identity.brandSubtleHex,
      paper: identity.brandPaperHex,
    },
  }
}
