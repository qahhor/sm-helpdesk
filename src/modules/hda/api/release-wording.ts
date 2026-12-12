import 'server-only';
import * as z from 'zod';
import type { SystemActor } from '@/db/with-actor';
import type { Locale } from '@/i18n/locales';
import { runAi } from './run';

// Для релиза 14.3 не разрешает передачу названий задач и идей. Их подставляет портал после ответа модели.
const template = z.string().trim().min(9).max(150);
const wording = z.strictObject({ idea: template, task: template });
export async function releaseWording(actor: SystemActor, jobId: string, locale: Locale) {
  if (actor.type !== 'system') throw new Error('hda: задача только для системы');
  const response = await runAi(actor, {
    purpose: 'kb_release_draft', refId: jobId, orgId: null, schema: wording, maxTokens: 200, structured: true,
    system: 'Write two short release note templates in the requested language. Each has one literal {subject} placeholder for a feature or task title. Use neutral wording, no invented details, links or formatting. Return idea and task.',
    data: `<release_wording language="${locale}"/>`,
  });
  if (response.status !== 'ok') return null;
  const valid = (s: string) => s.split('{subject}').length === 2 && !/[<>\n\r]|https?:\/\//i.test(s);
  return valid(response.value.idea) && valid(response.value.task) ? response.value : null;
}
