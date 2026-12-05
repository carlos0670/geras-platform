import { z } from 'zod'

export const holidayScopeSchema = z.enum(['nacional', 'municipal', 'lar'])

export type HolidayScope = z.infer<typeof holidayScopeSchema>

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/)

export const facilityColorsSchema = z.strictObject({
  primary: hexColor,
  primaryDeep: hexColor,
  subtle: hexColor,
  paper: hexColor,
})

export const logoUploadSchema = z.strictObject({
  originalName: z.string().trim().min(1).max(180),
  mimeType: z.enum(['image/png', 'image/jpeg', 'image/webp']),
  contentBase64: z.string().regex(/^[A-Za-z0-9+/]+={0,2}$/).max(2_100_000),
})

const textField = (max: number) => z.string().trim().max(max)

const optionalEmail = z
  .string()
  .trim()
  .max(200)
  .refine((value) => value === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))

const optionalDate = z
  .string()
  .trim()
  .refine((value) => value === '' || /^\d{4}-\d{2}-\d{2}$/.test(value))

const timeField = z
  .string()
  .trim()
  .transform((value) => value.slice(0, 5))
  .refine((value) => /^\d{2}:\d{2}$/.test(value))

export const saveFacilityIdentitySchema = z.strictObject({
  name: z.string().trim().min(1).max(200),
  legalName: textField(200),
  taxId: textField(32),
  address: textField(300),
  postalCode: textField(16),
  city: textField(120),
  municipality: textField(120),
  phone: textField(40),
  email: optionalEmail,
  launchOn: optionalDate,
  visitHoursStart: timeField,
  visitHoursEnd: timeField,
  colors: facilityColorsSchema,
  logo: logoUploadSchema.nullable().optional(),
})

export const addHolidaySchema = z.strictObject({
  holidayDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  name: z.string().trim().min(1).max(120),
  scope: holidayScopeSchema,
})

export const removeHolidaySchema = z.strictObject({
  holidayId: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i),
})

export type FacilityColors = z.infer<typeof facilityColorsSchema>
export type LogoUpload = z.infer<typeof logoUploadSchema>
export type SaveFacilityIdentityInput = z.infer<typeof saveFacilityIdentitySchema>

export type FacilityHoliday = {
  id: string
  holidayDate: string
  name: string
  scope: HolidayScope
}

export type FacilityIdentity = {
  name: string
  legalName: string | null
  taxId: string | null
  address: string | null
  postalCode: string | null
  city: string | null
  municipality: string | null
  phone: string | null
  email: string | null
  launchOn: string | null
  visitHoursStart: string
  visitHoursEnd: string
  colors: FacilityColors
  logo: { url: string; originalName: string } | null
  holidays: FacilityHoliday[]
}
