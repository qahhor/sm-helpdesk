import * as z from 'zod';
import { KB_AUDIENCES, PRODUCT_VERSION_PATTERN } from './pref';

const positiveNumber = z.number().int().positive().max(999999999999);
const translation = z.strictObject({ title: z.string().trim().max(200), intro: z.string().trim().max(4000) });
// Метка на месте названия задачи трекера в предложенном пункте: название может назвать клиента, поэтому формулировку
// пишет редактор, а публикация с меткой закрыта (решение 0254).
export { RELEASE_SUBJECT_MARK } from './pref';
const linkIds = z.array(z.uuid().toLowerCase()).max(100).refine(ids => new Set(ids).size === ids.length);
const itemText = z.string().trim().max(4000);
export const releaseDraftInput = z.strictObject({
  releaseId: z.uuid().optional(),
  revision: z.number().int().positive().optional(),
  version: z.string().trim().regex(PRODUCT_VERSION_PATTERN),
  releasedAt: z.iso.date(),
  audience: z.enum(KB_AUDIENCES),
  links: z.strictObject({ tasks: linkIds, tickets: linkIds }).optional(),
  moduleIds: z.array(z.uuid()).max(100),
  translations: z.strictObject({ ru: translation, uz: translation, en: translation }),
  items: z.array(z.strictObject({
    kind: z.enum(['new', 'improved', 'fixed']),
    moduleId: z.uuid().nullable(),
    articleNumber: positiveNumber.nullable(),
    ideaNumber: positiveNumber.nullable(),
    problemNumber: positiveNumber.nullable(),
    texts: z.strictObject({ ru: itemText, uz: itemText, en: itemText }),
  })).max(100),
}).refine((d) => Boolean(d.releaseId) === Boolean(d.revision));

export type ReleaseDraftInput = z.infer<typeof releaseDraftInput>;
export type ReleaseDraft = ReleaseDraftInput & { releaseId: string; revision: number; status: 'draft' | 'published'; readOnlyLinks: boolean };
export type ReleaseItemInput = ReleaseDraftInput['items'][number];
export const emptyReleaseTranslations = () => ({ ru: { title: '', intro: '' }, uz: { title: '', intro: '' }, en: { title: '', intro: '' } });
