import { z } from 'zod'
import { inspectLogo, isHm, isIsoDate, isLogoMime, LOGO_MIME_TYPES, visitHoursAreOrdered } from './rules.ts'

const optionalText = (max: number) => z.string().trim().max(max)

const hexColor = z.string().trim().regex(/^#[0-9A-Fa-f]{6}$/, 'Cor inválida. Use #RRGGBB.')

export const updateFacilityProfileSchema = z
  .object({
    name: z.string().trim().min(1, 'O nome do lar é obrigatório.').max(160),
    legalName: optionalText(160),
    taxId: optionalText(32),
    address: optionalText(240),
    postalCode: optionalText(16),
    city: optionalText(80),
    municipality: optionalText(80),
    phone: optionalText(40),
    email: z
      .string()
      .trim()
      .max(160)
      .refine((value) => value === '' || z.email().safeParse(value).success, 'Email inválido.'),
    invoiceSeriesPrefix: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9]{1,10}$/, 'A série deve ter 1 a 10 caracteres alfanuméricos.'),
    launchOn: z.string().trim().refine((value) => value === '' || isIsoDate(value), 'Data de arranque inválida.'),
    visitHoursStart: z.string().trim().refine(isHm, 'Hora de início inválida.'),
    visitHoursEnd: z.string().trim().refine(isHm, 'Hora de fim inválida.'),
  })
  .superRefine((value, ctx) => {
    if (!isHm(value.visitHoursStart) || !isHm(value.visitHoursEnd)) return
    if (!visitHoursAreOrdered(value.visitHoursStart, value.visitHoursEnd)) {
      ctx.addIssue({
        code: 'custom',
        path: ['visitHoursEnd'],
        message: 'O fim das visitas tem de ser depois do início.',
      })
    }
  })

export const updateFacilityBrandSchema = z.object({
  brandPrimaryHex: hexColor,
  brandPrimaryDeepHex: hexColor,
  brandSubtleHex: hexColor,
  brandPaperHex: hexColor,
})

export const uploadFacilityLogoSchema = z
  .object({
    originalName: z.string().trim().min(1, 'O nome do ficheiro é obrigatório.').max(180),
    mimeType: z.enum(LOGO_MIME_TYPES, 'O logotipo tem de ser PNG, JPEG ou WebP.'),
    base64Data: z.string().min(1, 'Logotipo inválido.'),
  })
  .superRefine((value, ctx) => {
    if (!isLogoMime(value.mimeType)) return
    const inspected = inspectLogo(value.base64Data, value.mimeType)
    if (!inspected.ok) {
      ctx.addIssue({ code: 'custom', path: ['base64Data'], message: inspected.message })
    }
  })

export const createHolidaySchema = z.object({
  holidayDate: z.string().trim().refine(isIsoDate, 'Data inválida.'),
  name: z.string().trim().min(1, 'O nome do feriado é obrigatório.').max(120),
  scope: z.enum(['nacional', 'municipal', 'lar'], 'Âmbito inválido.'),
})

export const deleteHolidaySchema = z.object({
  id: z.uuid('Feriado inválido.'),
})

export type FacilityProfileInput = z.infer<typeof updateFacilityProfileSchema>
export type FacilityBrandInput = z.infer<typeof updateFacilityBrandSchema>
export type FacilityLogoInput = z.infer<typeof uploadFacilityLogoSchema>
export type HolidayInput = z.infer<typeof createHolidaySchema>
