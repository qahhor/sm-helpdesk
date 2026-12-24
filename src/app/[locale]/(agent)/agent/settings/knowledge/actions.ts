'use server';

import * as z from 'zod';
import { isHdaError, saveAiDailyLimit } from '@/modules/hda/api/settings';
import { saveAiAuthoring } from '@/modules/hdk/api/ai-authoring';
import { isHdkError } from '@/modules/hdk/api/errors';
import { saveAllowedDomains } from '@/modules/hdk/api/publish';
import { savePopularQueries } from '@/modules/hdk/api/popular-queries';
import { saveCurrentProductVersion } from '@/modules/hdk/api/screenshots';
import { requireStaffActor } from '@/modules/hdu/api';

const update = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('links'), domains: z.string().max(10000) }),
  z.strictObject({ kind: z.literal('limit'), limit: z.string().regex(/^\d+$/) }),
  z.strictObject({ kind: z.literal('version'), version: z.string().trim().max(12) }),
  z.strictObject({ kind: z.literal('authoring'), enabled: z.boolean() }),
  z.strictObject({ kind: z.literal('phrases'), ru: z.string(), uz: z.string(), en: z.string() }),
]);

export type KnowledgeUpdate = z.infer<typeof update>;
export type SaveResult = { ok: true; value: KnowledgeUpdate } |
  { ok: false; reason: 'domain' | 'invalid_input' | 'forbidden' | 'stale_session' | 'problem'; invalid?: string };

// Сервер возвращает нормализованное значение только изменённого блока. Не переносим ввод в адрес.
export async function saveKnowledgeAction(input: KnowledgeUpdate): Promise<SaveResult> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const parsed = update.safeParse(input);
  if (!parsed.success) return { ok: false, reason: 'invalid_input' };
  const data = parsed.data;
  try {
    switch (data.kind) {
      case 'links': {
        const result = await saveAllowedDomains(staff, { text: data.domains });
        return result.ok ? { ok: true, value: { kind: data.kind, domains: result.domains.join('\n') } }
          : { ok: false, reason: 'domain', invalid: result.invalid };
      }
      case 'limit':
        await saveAiDailyLimit(staff, { limit: data.limit });
        return { ok: true, value: { kind: data.kind, limit: String(Number(data.limit)) } };
      case 'version': {
        const { version } = await saveCurrentProductVersion(staff, { version: data.version });
        return { ok: true, value: { kind: data.kind, version: version ?? '' } };
      }
      case 'authoring':
        await saveAiAuthoring(staff, { enabled: data.enabled });
        return { ok: true, value: data };
      case 'phrases': {
        const phrases = await savePopularQueries(staff, { ru: data.ru, uz: data.uz, en: data.en });
        return { ok: true, value: { kind: data.kind, ru: phrases.ru.join('\n'), uz: phrases.uz.join('\n'), en: phrases.en.join('\n') } };
      }
    }
  } catch (error) {
    if ((isHdkError(error) || isHdaError(error)) && (error.code === 'invalid_input' || error.code === 'forbidden' || error.code === 'stale_session')) {
      return { ok: false, reason: error.code };
    }
    throw error;
  }
}
