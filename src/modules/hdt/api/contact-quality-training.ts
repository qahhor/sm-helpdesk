import 'server-only';
import * as z from 'zod';
import { readSettings, type StaffContext } from '@/modules/hdc/api';
import { invalid } from '../contacts';
import { trainingLab } from '../contact-training';
import { HdtError } from '../error';
import { QA_CRITERIA } from '../pref';
import { contactAccess } from './contacts';

export const selector = z.strictObject({ language: z.enum(['ru', 'uz', 'en']), channel: z.enum(['chat', 'phone']) });
const examples = {
  ru: ['Как продлить подписку?', 'Откройте настройки подписки.', 'Проверьте срок.'],
  uz: ['Obunani qanday uzaytiraman?', 'Obuna sozlamalarini oçing.', 'Muddatni tekşiring.'],
  en: ['How do I renew?', 'Open subscription settings.', 'Check the renewal date.'],
} as const;

async function enabled(phone: boolean) {
  const flags = await readSettings(['cc1.analysis', 'cc1.transcription']);
  return flags.get('cc1.analysis') === true && (!phone || flags.get('cc1.transcription') === true);
}

/** Стенд Р7 принимает только ключ встроенного примера. Ответы создаёт локальная заглушка. */
export async function trainingExample(ctx: StaffContext, input: unknown) {
  if (process.env.NODE_ENV !== 'test' || !(await contactAccess(ctx)).manager) throw new HdtError('forbidden');
  return runTrainingExample(input);
}

export async function runTrainingExample(input: unknown) {
  if (process.env.NODE_ENV !== 'test') throw new HdtError('forbidden');
  const parsed = selector.safeParse(input);
  if (!parsed.success) invalid();
  const { language, channel } = parsed.data;
  const phone = channel === 'phone';
  if (!(await enabled(phone))) return { status: 'disabled' } as const;
  const [question, answer, advice] = examples[language];
  const run = trainingLab(
    () => true,
    'local-v1',
    async () => ({
      issue: { text: question, source: 'q' },
      actions: [{ text: answer, source: 'a' }],
      promises: [],
      concerns: [],
      findings: QA_CRITERIA.map((criterion) => ({
        criterion,
        evidence: 'a',
        confidence: 1,
        value: criterion === 'correct' ? 1 : 2,
        advice,
      })),
    }),
    { maxRuns: 1 },
  );
  try {
    const result = await run({
      synthetic: true,
      language,
      channel,
      lines: [
        { id: 'q', speaker: 'client', text: question, from: 0, to: 2 },
        { id: 'a', speaker: 'staff', text: answer, from: 2, to: 5 },
      ],
    });
    return (await enabled(phone)) ? result : ({ status: 'disabled' } as const);
  } finally {
    run.clear();
  }
}
